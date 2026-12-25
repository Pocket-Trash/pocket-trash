import type { Database } from "@package/database";
import { schema } from "@package/database";
import {
  createLogger,
  createNoopLogger,
  type LogEvent,
  loggerMessages,
} from "@package/logger";
import { createUploadStorage, sha256 } from "@package/storage";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { collectionAuditEvents } from "../db/audit/collections.js";
import { createAuditService } from "../db/audit/index.js";
import { productAuditEvents } from "../db/audit/products.js";
import { resourceAuditEvents } from "../db/audit/resources.js";
import { hashLogIdentifier } from "../logging.js";
import { createResourcesService } from "../resources/index.js";
import { selectCollectionCover } from "./image-records.js";
import { createStorageService } from "./index.js";

/** PostgreSQL URL enabling the opt-in storage integration suite. */
const url = process.env.STORAGE_TEST_DATABASE_URL;
describe.skipIf(!url)("storage sessions against PostgreSQL", () => {
  const pool = new pg.Pool({ connectionString: url });
  const db = drizzle({
    client: pool,
    relations: schema.relations,
  }) as unknown as Database;
  const objects = new Map<string, Uint8Array>();
  let failDelete = false;
  const storage = createUploadStorage({
    accessKey: "key",
    endpoint: "https://storage.test",
    zoneName: "zone",
    cdnBaseUrl: "https://cdn.test",
    folderPrefix: "resources/dev",
    imageFolderPrefix: "images/dev",
    /**
     * Emulates Bunny object writes and deletes in memory.
     *
     * @param input - Storage API request URL.
     * @param init - Request method and body.
     * @returns Successful creation or deletion response.
     * @rejects When the request URL is invalid or the test enables a simulated deletion failure.
     */
    fetch: async (input, init) => {
      const path = decodeURIComponent(new URL(String(input)).pathname).replace(
        /^\/zone\//u,
        "",
      );
      if (init?.method === "DELETE") {
        if (failDelete) throw new Error("Bunny unavailable");
        objects.delete(path);
        return new Response(null, { status: 200 });
      }
      objects.set(
        path,
        new Uint8Array(await new Response(init?.body).arrayBuffer()),
      );
      return new Response(null, { status: 201 });
    },
  });
  const events: LogEvent[] = [];
  const logger = createLogger({
    app: "api",
    environment: "test",
    transports: [
      {
        /**
         * Captures a structured log event for assertions.
         *
         * @param event - Storage event emitted by the service.
         */
        log(event) {
          events.push(event);
        },
      },
    ],
  });
  const service = createStorageService({
    audit: createAuditService(logger, [
      ...collectionAuditEvents,
      ...productAuditEvents,
      ...resourceAuditEvents,
    ]),
    db,
    storage,
    logger,
  });
  const actor = { clerkId: "storage-test-owner", role: "user" } as const;
  const admin = { clerkId: "admin", role: "admin" } as const;
  const image = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aB9sAAAAASUVORK5CYII=",
    "base64",
  );
  const pdf = new TextEncoder().encode("%PDF-1.7 test");
  let productId: number, collectionId: number, itemId: number, makerId: number;
  beforeAll(async () => {
    const user = await pool.query(
      "insert into users(clerk_id) values($1) returning id",
      [actor.clerkId],
    );
    await pool.query("insert into users(clerk_id) values($1)", [admin.clerkId]);
    const collection = await pool.query(
      "insert into user_collection(owner_id,name,normalized_name) values($1,'Test collection','test collection') returning id",
      [user.rows[0].id],
    );
    collectionId = Number(collection.rows[0].id);
    const item = await pool.query(
      "insert into collection_item(owner_id,collection_id) values($1,$2) returning id",
      [user.rows[0].id, collectionId],
    );
    itemId = Number(item.rows[0].id);
    const maker = await pool.query(
      "insert into makers(name, slug) values('Storage test maker', 'storage-test-maker') returning id",
    );
    makerId = Number(maker.rows[0].id);
    const type = await pool.query(
      "insert into product_types(name,slug) values('Storage test type','storage-test-type') returning id",
    );
    const product = await pool.query(
      "insert into product(product_type_id,maker_id,name,slug,owner_clerk_id) values($1,$2,'Storage test product','storage-test-product',$3) returning id",
      [type.rows[0].id, maker.rows[0].id, actor.clerkId],
    );
    productId = Number(product.rows[0].id);
  });
  afterAll(async () => {
    await pool.end();
  });
  /**
   * Builds one upload-manifest entry with its computed digest.
   *
   * @param bytes - File contents used for size and digest metadata.
   * @param kind - Whether the upload is an image or resource file.
   * @param name - Original filename.
   * @param type - Declared content type.
   * @returns Upload manifest entry matching the supplied bytes.
   * @rejects When hashing fails.
   */
  async function manifest(
    bytes: Uint8Array,
    kind: "image" | "file",
    name: string,
    type: string,
  ) {
    return {
      kind,
      fileName: name,
      contentType: type,
      size: bytes.length,
      sha256: await sha256(bytes),
    };
  }
  /**
   * Uploads every reserved session file from a filename-to-bytes map.
   *
   * @param session - Reserved session and its upload descriptors.
   * @param bytes - File contents keyed by original filename.
   * @param uploadActor - Actor that owns the upload session.
   * @rejects When bytes are missing or a service upload fails.
   */
  async function put(
    session: {
      /** Upload session UUID. */
      id: string;
      /** Files reserved by the session. */
      uploads: Array<{
        /** Reserved upload file UUID. */
        id: string;
        /** Original filename used to find test bytes. */
        fileName: string;
        /** Content type sent with the upload request. */
        contentType: string;
      }>;
    },
    bytes: Record<string, Uint8Array>,
    uploadActor: {
      /** Clerk account identifier. */
      clerkId: string;
      /** Authorization role. */
      role: "admin" | "user";
    } = actor,
  ) {
    for (const file of session.uploads) {
      const body = bytes[file.fileName];
      if (!body) throw new Error("Missing test body");
      await service.upload(
        session.id,
        file.id,
        uploadActor,
        new Request("https://api.test/upload", {
          method: "PUT",
          body: new Uint8Array(body),
          headers: {
            "content-type": file.contentType,
            "content-length": String(body.length),
          },
        }),
      );
    }
  }
  it("restricts maker uploads to product managers and preserves ordered shared images", async () => {
    const firstBytes = new Uint8Array([...image, 31]);
    const secondBytes = new Uint8Array([...image, 32]);
    const files = [
      await manifest(firstBytes, "image", "maker-first.png", "image/png"),
      await manifest(secondBytes, "image", "maker-second.png", "image/png"),
    ];
    const value = { target: { type: "maker", id: makerId }, files } as const;

    await expect(service.create(value, actor)).rejects.toMatchObject({
      code: "session_not_found",
      status: 404,
    });
    const session = await service.create(value, admin);
    await put(
      session,
      {
        "maker-first.png": firstBytes,
        "maker-second.png": secondBytes,
      },
      admin,
    );
    await service.completeUpload(session.id, admin);

    const rows = (
      await pool.query(
        "select position, object_path from maker_image where maker_id=$1 order by position",
        [makerId],
      )
    ).rows;
    expect(rows.map(({ position }) => position)).toEqual([0, 1]);
    expect(rows[0]?.object_path).toContain(`/makers/${makerId}/`);
    await expect(
      service.create(
        {
          target: { type: "maker", id: makerId },
          files: [files[0]],
        },
        admin,
      ),
    ).rejects.toMatchObject({ code: "duplicate_active" });
  });
  it("replaces a maker's logo of one theme and keeps the gallery", async () => {
    const logo = { height: 64, kind: "logo_light", width: 180 } as const;
    /**
     * Uploads one logo for the test maker.
     *
     * @param bytes - Image bytes.
     * @param name - File name.
     * @returns Completion after the session completes.
     * @rejects When the session is refused.
     */
    const uploadLogo = async (bytes: Uint8Array, name: string) => {
      const session = await service.create(
        {
          files: [await manifest(bytes, "image", name, "image/png")],
          payload: logo,
          target: { id: makerId, type: "maker" },
        },
        admin,
      );
      await put(session, { [name]: bytes }, admin);
      await service.completeUpload(session.id, admin);
    };
    await uploadLogo(new Uint8Array([...image, 41]), "light-1.png");
    await uploadLogo(new Uint8Array([...image, 42]), "light-2.png");

    const rows = (
      await pool.query(
        "select id, kind, width, height, deleted_by_role, file_name from maker_image where maker_id=$1 and kind <> 'gallery' order by id",
        [makerId],
      )
    ).rows;
    expect(rows).toEqual([
      expect.objectContaining({
        deleted_by_role: "admin",
        file_name: "light-1.png",
      }),
      expect.objectContaining({
        deleted_by_role: null,
        file_name: "light-2.png",
        height: 64,
        kind: "logo_light",
        width: 180,
      }),
    ]);
    const deletions = await pool.query(
      "select after_state from audit_event where action = 'products.maker_image.deleted' and target_id = $1",
      [String(makerId)],
    );
    expect(deletions.rows).toEqual([
      { after_state: { deleted: true, imageId: Number(rows[0]?.id) } },
    ]);
    const gallery = await pool.query(
      "select 1 from maker_image where maker_id=$1 and kind = 'gallery' and deleted_at is null",
      [makerId],
    );
    expect(gallery.rowCount).toBe(2);
  });

  it.each([
    ["a logo without a size", { kind: "logo_dark" }, "maker"],
    [
      "a logo on a product",
      { height: 64, kind: "logo_dark", width: 180 },
      "product",
    ],
  ] as const)("refuses %s", async (_, payload, type) => {
    const bytes = new Uint8Array([...image, 43]);
    await expect(
      service.create(
        {
          files: [await manifest(bytes, "image", "logo.png", "image/png")],
          payload,
          target: { id: type === "maker" ? makerId : productId, type },
        },
        admin,
      ),
    ).rejects.toMatchObject({ code: "invalid_request" });
  });

  it("refuses two images in one logo upload", async () => {
    await expect(
      service.create(
        {
          files: [
            await manifest(
              new Uint8Array([...image, 44]),
              "image",
              "a.png",
              "image/png",
            ),
            await manifest(
              new Uint8Array([...image, 45]),
              "image",
              "b.png",
              "image/png",
            ),
          ],
          payload: { height: 64, kind: "logo_dark", width: 180 },
          target: { id: makerId, type: "maker" },
        },
        admin,
      ),
    ).rejects.toMatchObject({ code: "invalid_request" });
  });

  it("creates no draft, completes atomically, reserves versions and retains original image bytes", async () => {
    const files = [
      await manifest(pdf, "file", "design.pdf", "application/pdf"),
      await manifest(image, "image", "cover.png", "image/png"),
    ];
    const session = await service.create(
      {
        target: { type: "resource" },
        payload: {
          operation: "create",
          name: "Resource test",
          description: "Test resource",
          categories: ["Tools"],
          isPrivate: true,
        },
        files,
      },
      actor,
    );
    expect(
      (await pool.query("select id from resources where name='Resource test'"))
        .rowCount,
    ).toBe(0);
    await expect(
      service.completeUpload(session.id, actor),
    ).rejects.toMatchObject({ code: "uploads_incomplete" });
    await put(session, { "design.pdf": pdf, "cover.png": image });
    const result = await service.completeUpload(session.id, actor);
    expect(result).toMatchObject({ version: 1 });
    await expect(service.completeUpload(session.id, actor)).resolves.toEqual(
      result,
    );
    await logger.flush();
    const sessionEvents = events.filter(
      (event) =>
        event.attributes?.sessionIdHash === hashLogIdentifier(session.id),
    );
    expect(
      sessionEvents.find(
        (event) =>
          event.message ===
          `${loggerMessages.database.storage.create}.succeeded`,
      )?.attributes,
    ).toMatchObject({
      targetType: "resource",
      fileCount: 2,
      imageCount: 1,
      resourceFileCount: 1,
      actorClerkIdHash: hashLogIdentifier(actor.clerkId),
    });
    for (const file of session.uploads) {
      expect(
        sessionEvents.find(
          (event) =>
            event.message ===
              `${loggerMessages.database.storage.upload}.succeeded` &&
            event.attributes?.fileIdHash === hashLogIdentifier(file.id),
        )?.attributes,
      ).toMatchObject({
        targetType: "resource",
        fileType: file.kind === "image" ? "resource_image" : "resource_file",
        fileCount: 1,
      });
      expect(JSON.stringify(sessionEvents)).not.toContain(file.id);
    }
    expect(
      sessionEvents.find(
        (event) =>
          event.message ===
          `${loggerMessages.database.storage.completeUpload}.failed`,
      )?.attributes,
    ).toMatchObject({
      targetType: "resource",
      fileCount: 2,
      imageCount: 1,
      resourceFileCount: 1,
    });
    const completions = sessionEvents.filter(
      (event) =>
        event.message ===
        `${loggerMessages.database.storage.completeUpload}.succeeded`,
    );
    expect(completions[0]?.attributes).toMatchObject({
      targetType: "resource",
      fileCount: 2,
    });
    expect(completions[1]?.attributes).toMatchObject({
      targetType: "resource",
      alreadyCompleted: true,
    });
    expect(completions[1]?.attributes).not.toHaveProperty("fileCount");
    if (!("resourceId" in result)) throw new Error("Expected resource");
    const rows = await pool.query(
      "select f.object_path from resource_files f join resource_versions v on v.id=f.version_id where v.resource_id=$1",
      [result.resourceId],
    );
    expect(rows.rows[0].object_path).toBe(
      `resources/dev/${result.resourceId}/v1/${await sha256(pdf)}.pdf`,
    );
    expect(
      objects.get(
        `images/dev/resources/${result.resourceId}/${await sha256(image)}.png`,
      ),
    ).toEqual(new Uint8Array(image));
    expect(
      (
        await pool.query(
          "select type from resource_notifications where resource_id=$1",
          [result.resourceId],
        )
      ).rows
        .map((row) => row.type)
        .sort(),
    ).toEqual(["category_created", "resource_created"]);
    const version = await service.create(
      {
        target: { type: "resource", id: result.resourceId },
        payload: { operation: "version" },
        files: [files[0]],
      },
      actor,
    );
    await expect(
      service.create(
        {
          target: { type: "resource", id: result.resourceId },
          payload: { operation: "version" },
          files: [files[0]],
        },
        actor,
      ),
    ).rejects.toMatchObject({ code: "upload_in_progress" });
    await put(version, { "design.pdf": pdf });
    await expect(service.completeUpload(version.id, actor)).resolves.toEqual({
      resourceId: result.resourceId,
      version: 2,
    });
    expect(
      objects.has(
        `resources/dev/${result.resourceId}/v2/${await sha256(pdf)}.pdf`,
      ),
    ).toBe(true);
    const cover = await pool.query(
      "select id from resource_images where resource_id=$1",
      [result.resourceId],
    );
    await expect(
      service.deleteFile({
        fileType: "resource_image",
        fileId: Number(cover.rows[0].id),
        actor,
      }),
    ).rejects.toMatchObject({ code: "invalid_request" });
    const download = await pool.query(
      "select f.id from resource_files f join resource_versions v on v.id=f.version_id where v.resource_id=$1 limit 1",
      [result.resourceId],
    );
    await expect(
      service.deleteFile({
        fileType: "resource_file",
        fileId: Number(download.rows[0].id),
        actor,
      }),
    ).rejects.toMatchObject({ code: "invalid_request" });
  });
  it("emits one category notification across concurrent and existing categories", async () => {
    const files = [
      await manifest(pdf, "file", "merge.pdf", "application/pdf"),
      await manifest(image, "image", "merge.png", "image/png"),
    ];
    const sessions = await Promise.all(
      ["One", "Two"].map(async (suffix) => {
        const session = await service.create(
          {
            target: { type: "resource" },
            payload: {
              operation: "create",
              name: `Merge resource ${suffix}`,
              description: "Merge action test",
              categories: ["Merge Action Category"],
              isPrivate: false,
            },
            files,
          },
          actor,
        );
        await put(session, { "merge.pdf": pdf, "merge.png": image });
        return session;
      }),
    );

    await expect(
      Promise.all(
        sessions.map((session) => service.completeUpload(session.id, actor)),
      ),
    ).resolves.toHaveLength(2);

    const category = await pool.query(
      "select id from resource_categories where slug = 'merge-action-category'",
    );
    expect(category.rowCount).toBe(1);
    /**
     * Counts persisted resource notifications for retry assertions.
     *
     * @returns Current resource-notification row count.
     * @rejects When the count query fails.
     */
    const notifications = async () =>
      Number(
        (
          await pool.query(
            "select count(*)::int as count from resource_notifications where type = 'category_created' and category_id = $1",
            [category.rows[0].id],
          )
        ).rows[0].count,
      );
    await expect(notifications()).resolves.toBe(1);

    const existing = await service.create(
      {
        target: { type: "resource" },
        payload: {
          operation: "create",
          name: "Existing merge resource",
          description: "Existing category test",
          categories: ["Merge Action Category"],
          isPrivate: false,
        },
        files,
      },
      actor,
    );
    await put(existing, { "merge.pdf": pdf, "merge.png": image });
    await service.completeUpload(existing.id, actor);

    await expect(notifications()).resolves.toBe(1);
  });
  it("uses all image targets, accepts collection batches, and replaces a deleted cover", async () => {
    const file = await manifest(image, "image", "photo.png", "image/png");
    for (const target of [
      { type: "product", id: productId },
      { type: "collection", id: collectionId },
      { type: "collection_item", id: itemId },
    ] as const) {
      await expect(
        service.create(
          { target, files: [file] },
          { clerkId: "stranger", role: "user" },
        ),
      ).rejects.toMatchObject({ code: "session_not_found" });
      const results = await Promise.allSettled([
        service.create({ target, files: [file] }, actor),
        service.create({ target, files: [file] }, actor),
      ]);
      expect(
        results.filter((result) => result.status === "fulfilled"),
      ).toHaveLength(1);
      const winner = results.find((result) => result.status === "fulfilled");
      if (winner?.status !== "fulfilled") throw new Error("No winning session");
      await put(winner.value, { "photo.png": image });
      await service.completeUpload(winner.value.id, actor);
      await expect(
        service.create({ target, files: [file] }, actor),
      ).rejects.toMatchObject({ code: "duplicate_active" });
    }
    const replacementBytes = new Uint8Array([...image, 0]);
    const replacementFile = await manifest(
      replacementBytes,
      "image",
      "replacement.png",
      "image/png",
    );
    const galleryBytes = new Uint8Array([...image, 0, 1]);
    const galleryFile = await manifest(
      galleryBytes,
      "image",
      "gallery.png",
      "image/png",
    );
    const replacementSession = await service.create(
      {
        target: { type: "collection", id: collectionId },
        files: [replacementFile, galleryFile],
      },
      actor,
    );
    await put(replacementSession, {
      "gallery.png": galleryBytes,
      "replacement.png": replacementBytes,
    });
    await service.completeUpload(replacementSession.id, actor);
    const covers = await pool.query(
      "select id,is_current,position from collection_image where collection_id=$1 order by position desc",
      [collectionId],
    );
    const currentId = Number(covers.rows[2].id);
    const selectedId = Number(covers.rows[1].id);
    const replacementId = Number(covers.rows[0].id);
    expect(covers.rows.map(({ is_current }) => is_current)).toEqual([
      false,
      false,
      true,
    ]);
    await expect(
      service.deleteFile({
        fileType: "collection_image",
        fileId: currentId,
        actor: { clerkId: "stranger", role: "user" },
      }),
    ).rejects.toMatchObject({ code: "session_not_found" });
    await Promise.all([
      db.transaction((tx) =>
        selectCollectionCover(tx, {
          collectionId,
          imageId: selectedId,
          actor,
        }),
      ),
      service.deleteFile({
        fileType: "collection_image",
        fileId: currentId,
        actor,
      }),
    ]);
    const afterConcurrentChange = await pool.query(
      "select id,is_current,position from collection_image where collection_id=$1 order by position desc",
      [collectionId],
    );
    expect(afterConcurrentChange.rows).toEqual([
      { id: String(replacementId), is_current: false, position: 2 },
      { id: String(selectedId), is_current: true, position: 1 },
    ]);
    const laterBytes = new Uint8Array([...image, 0, 1, 2]);
    const laterFile = await manifest(
      laterBytes,
      "image",
      "later.png",
      "image/png",
    );
    const laterSession = await service.create(
      {
        target: { type: "collection", id: collectionId },
        files: [laterFile],
      },
      actor,
    );
    await put(laterSession, { "later.png": laterBytes });
    await service.completeUpload(laterSession.id, actor);
    const later = await pool.query(
      "select id,is_current from collection_image where collection_id=$1 order by position desc",
      [collectionId],
    );
    const laterId = Number(later.rows[0].id);
    expect(later.rows.map(({ is_current }) => is_current)).toEqual([
      false,
      false,
      true,
    ]);
    await service.deleteFile({
      fileType: "collection_image",
      fileId: laterId,
      actor: admin,
      reason: "Moderation test",
    });
    expect(
      (
        await pool.query(
          "select is_current from collection_image where id=$1",
          [selectedId],
        )
      ).rows[0]?.is_current,
    ).toBe(true);
    await service.deleteFile({
      fileType: "collection_image",
      fileId: selectedId,
      actor,
    });
    expect(
      (
        await pool.query(
          "select is_current from collection_image where id=$1",
          [replacementId],
        )
      ).rows[0]?.is_current,
    ).toBe(true);
    await service.deleteFile({
      fileType: "collection_image",
      fileId: replacementId,
      actor: admin,
      reason: "Moderation test",
    });
    expect(
      (
        await pool.query(
          "select count(*)::int as count from collection_image where collection_id=$1",
          [collectionId],
        )
      ).rows[0]?.count,
    ).toBe(0);
  });
  it("keeps attached objects during expiry cleanup and rejects incorrect file hashes", async () => {
    const bytes = new Uint8Array([...image, 0]);
    const file = await manifest(bytes, "image", "pending.png", "image/png");
    const session = await service.create(
      { target: { type: "product", id: productId }, files: [file] },
      actor,
    );
    const upload = session.uploads.at(0);
    if (!upload) throw new Error("No upload");
    await expect(
      service.upload(
        session.id,
        upload.id,
        actor,
        new Request("https://api.test/upload", {
          method: "PUT",
          body: new Uint8Array(bytes.length),
          headers: {
            "content-type": "image/png",
            "content-length": String(bytes.length),
          },
        }),
      ),
    ).rejects.toMatchObject({ code: "hash_mismatch" });
    const existing = `images/dev/products/${productId}/${await sha256(image)}.png`;
    await pool.query(
      "update upload_file set object_path=$1 where session_id=$2",
      [existing, session.id],
    );
    await pool.query(
      "update upload_session set expires_at=now()-interval '1 hour' where id=$1",
      [session.id],
    );
    await expect(service.cleanupExpired()).resolves.toBe(1);
    expect(objects.has(existing)).toBe(true);
    await logger.flush();
    expect(
      events.find(
        (event) =>
          event.message ===
            `${loggerMessages.database.storage.upload}.failed` &&
          event.attributes?.sessionIdHash === hashLogIdentifier(session.id),
      )?.attributes,
    ).toMatchObject({
      targetType: "product",
      fileType: "product_image",
      fileCount: 1,
      fileIdHash: hashLogIdentifier(upload.id),
    });
    expect(
      events
        .filter(
          (event) =>
            event.message ===
            `${loggerMessages.database.storage.cleanupExpired}.succeeded`,
        )
        .at(-1)?.attributes,
    ).toMatchObject({
      sessionCount: 1,
      removedSessionCount: 1,
      failedSessionCount: 0,
    });
  });
  it("routes buffered callers through reserved sessions and protects existing images during edits", async () => {
    const resources = createResourcesService(
      db,
      storage,
      createNoopLogger({ app: "web", environment: "test" }),
    );
    const created = await resources.create({
      actor,
      name: "Buffered resource",
      description: "Buffered test",
      categories: ["Tools"],
      files: [
        {
          bytes: pdf,
          fileName: "buffered.pdf",
          contentType: "application/pdf",
        },
      ],
      images: [
        { bytes: image, fileName: "cover.png", contentType: "image/png" },
      ],
    });
    const version = await resources.addVersion({
      actor,
      resourceId: created.id,
      files: [
        {
          bytes: pdf,
          fileName: "buffered.pdf",
          contentType: "application/pdf",
        },
      ],
    });
    expect(version.version).toBe(2);
    const cover = await pool.query(
      "select id,object_path,position from resource_images where resource_id=$1",
      [created.id],
    );
    expect(cover.rows[0].position).toBe(0);
    const update = {
      actor,
      resourceId: created.id,
      name: "Updated resource",
      description: "Updated",
      categories: ["Tools"],
      retainedImageIds: [],
      images: [
        { bytes: image, fileName: "same.png", contentType: "image/png" },
      ],
    };
    await expect(resources.update(update)).rejects.toThrow("already attached");
    expect(objects.has(cover.rows[0].object_path)).toBe(true);
    await expect(
      resources.update({
        ...update,
        images: [],
        retainedImageIds: [Number(cover.rows[0].id)],
      }),
    ).resolves.toEqual({ id: created.id });
  });
  it("retains reservations when expiry deletion fails and releases them after retry", async () => {
    const bytes = new Uint8Array([...image, 1]);
    const file = await manifest(bytes, "image", "retry.png", "image/png");
    const value = { target: { type: "product", id: productId }, files: [file] };
    const session = await service.create(value, actor);
    await put(session, { "retry.png": bytes });
    await pool.query(
      "update upload_session set expires_at=now()-interval '1 hour' where id=$1",
      [session.id],
    );
    failDelete = true;
    try {
      expect(await service.cleanupExpired()).toBe(0);
      await logger.flush();
      expect(
        events
          .filter(
            (event) =>
              event.message ===
              `${loggerMessages.database.storage.cleanupExpired}.succeeded`,
          )
          .at(-1)?.attributes,
      ).toMatchObject({
        sessionCount: 1,
        removedSessionCount: 0,
        failedSessionCount: 1,
      });
      expect(
        events.find(
          (event) =>
            event.message === loggerMessages.database.storage.cleanupRetry &&
            event.attributes?.sessionIdHash === hashLogIdentifier(session.id),
        )?.attributes,
      ).toMatchObject({
        targetType: "product",
        fileCount: 1,
        imageCount: 1,
        resourceFileCount: 0,
      });
    } finally {
      failDelete = false;
    }
    await expect(service.create(value, actor)).rejects.toMatchObject({
      code: "duplicate_active",
    });
    expect(await service.cleanupExpired()).toBe(1);
    expect(
      objects.has(
        `images/dev/products/${productId}/${await sha256(bytes)}.png`,
      ),
    ).toBe(false);
    await expect(service.create(value, actor)).resolves.toHaveProperty("id");
  });
  it("rolls back logical deletion without losing the object, reserves queued paths, and retries Bunny failures", async () => {
    const bytes = new Uint8Array([...image, 21]);
    const file = await manifest(
      bytes,
      "image",
      "private-file.png",
      "image/png",
    );
    const value = { target: { type: "product", id: productId }, files: [file] };
    const session = await service.create(value, actor);
    await put(session, { "private-file.png": bytes });
    await service.completeUpload(session.id, actor);
    const row = (
      await pool.query(
        "select id,object_path from product_image where product_id=$1 and sha256=$2",
        [productId, file.sha256],
      )
    ).rows[0];
    await pool.query(
      `create function reject_test_delete() returns trigger language plpgsql as $$ begin raise exception 'secret SQL payload private-file.png'; end $$`,
    );
    await pool.query(
      `create constraint trigger reject_test_delete after delete on product_image deferrable initially deferred for each row execute function reject_test_delete()`,
    );
    try {
      await expect(
        service.deleteFile({
          fileType: "product_image",
          fileId: Number(row.id),
          actor,
        }),
      ).rejects.toThrow();
      expect(
        (await pool.query("select id from product_image where id=$1", [row.id]))
          .rowCount,
      ).toBe(1);
      expect(
        (
          await pool.query(
            "select 1 from storage_object_deletion where object_path=$1",
            [row.object_path],
          )
        ).rowCount,
      ).toBe(0);
      expect(objects.has(row.object_path)).toBe(true);
    } finally {
      await pool.query("drop trigger reject_test_delete on product_image");
      await pool.query("drop function reject_test_delete()");
    }
    failDelete = true;
    try {
      await service.deleteFile({
        fileType: "product_image",
        fileId: Number(row.id),
        actor,
      });
    } finally {
      failDelete = false;
    }
    expect(
      (await pool.query("select id from product_image where id=$1", [row.id]))
        .rowCount,
    ).toBe(0);
    expect(objects.has(row.object_path)).toBe(true);
    await expect(service.create(value, actor)).rejects.toMatchObject({
      code: "upload_in_progress",
    });
    failDelete = true;
    try {
      await service.cleanupExpired();
    } finally {
      failDelete = false;
    }
    expect(objects.has(row.object_path)).toBe(true);
    expect(
      (
        await pool.query(
          "select 1 from storage_object_deletion where object_path=$1",
          [row.object_path],
        )
      ).rowCount,
    ).toBe(1);
    await Promise.all([service.cleanupExpired(), service.cleanupExpired()]);
    expect(objects.has(row.object_path)).toBe(false);
    const retry = await service.create(value, actor);
    await put(retry, { "private-file.png": bytes });
    await service.completeUpload(retry.id, actor);
    await service.cleanupExpired();
    expect(objects.has(row.object_path)).toBe(true);

    await logger.flush();
    expect(
      events.some(
        (event) =>
          event.message === loggerMessages.database.storage.deletionRetry,
      ),
    ).toBe(true);
    expect(
      events.some(
        (event) =>
          event.message === loggerMessages.database.storage.cleanupRetry,
      ),
    ).toBe(true);
    expect(
      events.some(
        (event) =>
          event.message === `${loggerMessages.database.storage.upload}.failed`,
      ),
    ).toBe(true);
    const completionEvents = events.filter(
      (event) =>
        event.message ===
        `${loggerMessages.database.storage.completeUpload}.succeeded`,
    );
    expect(completionEvents.length).toBeGreaterThan(0);
    for (const outcome of ["succeeded", "failed"]) {
      expect(
        events.find(
          (event) =>
            event.message ===
              `${loggerMessages.database.storage.deleteFile}.${outcome}` &&
            event.attributes?.fileType === "product_image" &&
            event.attributes?.fileIdHash === hashLogIdentifier(String(row.id)),
        )?.attributes,
      ).toMatchObject({
        targetType: "product",
        fileType: "product_image",
        fileCount: 1,
      });
    }
    const serialized = JSON.stringify(events);
    for (const secret of [
      actor.clerkId,
      session.id,
      "secret SQL payload",
      "private-file.png",
      "Bunny unavailable",
      "https://cdn.test",
    ])
      expect(serialized).not.toContain(secret);
  });

  it("queues resource replacements and purges while protecting attached paths", async () => {
    const resources = createResourcesService(db, storage, logger);
    const created = await resources.create({
      actor,
      name: "Deletion test",
      description: "Test",
      categories: ["Tools"],
      files: [
        { bytes: pdf, fileName: "model.pdf", contentType: "application/pdf" },
      ],
      images: [
        { bytes: image, fileName: "cover.png", contentType: "image/png" },
      ],
    });
    const old = (
      await pool.query(
        "select object_path from resource_images where resource_id=$1",
        [created.id],
      )
    ).rows[0].object_path;
    const replacement = new Uint8Array([...image, 22]);
    const update = {
      actor,
      resourceId: created.id,
      name: "Updated",
      description: "Updated",
      categories: ["Tools"],
      retainedImageIds: [],
      images: [
        {
          bytes: replacement,
          fileName: "replacement.png",
          contentType: "image/png",
        },
      ],
    };
    failDelete = true;
    try {
      await resources.update(update);
    } finally {
      failDelete = false;
    }
    expect(objects.has(old)).toBe(true);
    await expect(
      resources.update({
        ...update,
        images: [
          { bytes: image, fileName: "old.png", contentType: "image/png" },
        ],
      }),
    ).rejects.toMatchObject({ code: "upload_in_progress" });
    await service.cleanupExpired();
    expect(objects.has(old)).toBe(false);
    const attached = (
      await pool.query(
        "select object_path from resource_images where resource_id=$1",
        [created.id],
      )
    ).rows[0].object_path;
    await pool.query(
      "insert into storage_object_deletion(object_path) values($1)",
      [attached],
    );
    await service.cleanupExpired();
    expect(objects.has(attached)).toBe(true);
    await resources.softDelete({
      actor,
      resourceId: created.id,
    });
    failDelete = true;
    try {
      await resources.permanentlyDelete({
        actor: { clerkId: "admin", role: "system_admin" },
        reason: "Expired retention period",
        resourceId: created.id,
      });
    } finally {
      failDelete = false;
    }
    expect(
      (await pool.query("select id from resources where id=$1", [created.id]))
        .rowCount,
    ).toBe(0);
    expect(objects.has(attached)).toBe(true);
    failDelete = true;
    try {
      await service.cleanupExpired();
    } finally {
      failDelete = false;
    }
    expect(objects.has(attached)).toBe(true);
    await service.cleanupExpired();
    expect(objects.has(attached)).toBe(false);
  });
});
