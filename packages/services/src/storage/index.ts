import { type AuditJsonObject, type Database, schema } from "@package/database";
import { type LogContext, type Logger, loggerMessages } from "@package/logger";
import {
  maxImageBytes,
  maxImageSessionBytes,
  maxImageSessionFiles,
  maxResourceFileBytes,
  maxResourceFiles,
  maxResourceImages,
  maxResourceSessionBytes,
  readBodyWithLimit,
  sha256,
  storageFetchTimeoutMs,
  type UploadStorage,
  uploadTargetTypes,
} from "@package/storage";
import { and, eq, isNull, lt, sql } from "drizzle-orm";
import { z } from "zod";
import {
  collectionAudit,
  writeCollectionAudit,
} from "../db/audit/collections.js";
import type { AuditService } from "../db/audit/index.js";
import {
  productAudit,
  writeProductAdminAudit,
  writeProductAudit,
} from "../db/audit/products.js";
import {
  loadResourceAuditContext,
  resourceAudit,
  resourceAuditAuthorization,
  writeResourceAudit,
} from "../db/audit/resources.js";
import { hashLogIdentifier, loggedMutation } from "../logging.js";
import { completeResource, completeVersion } from "./complete-resource.js";
import {
  assertCanEditTarget,
  assertMaterialScope,
  assertNoDuplicateImages,
  attachImages,
  imageTargets,
  lockTarget,
  type MakerLogoUpload,
} from "./image-records.js";
import {
  assertNotPendingDeletion,
  cleanupObjectDeletions,
  fileRecords,
  lockObjectPath,
  objectIsAttached,
  queueObjectDeletions,
} from "./object-lifecycle.js";
import { resourcePayload } from "./resource-payload.js";
import {
  type UploadActor,
  UploadSessionError,
  type UploadTarget,
} from "./types.js";

export type { UploadActor } from "./types.js";
export { UploadSessionError } from "./types.js";
/** Validates upload targets, file metadata, and per-session file limits. */
export const uploadManifestSchema = z.object({
  target: z.object({
    type: z.enum(uploadTargetTypes),
    id: z.number().int().positive().optional(),
  }),
  payload: z.record(z.string(), z.unknown()).optional(),
  files: z
    .array(
      z.object({
        kind: z.enum(["image", "file"]),
        fileName: z.string().min(1).max(255),
        contentType: z.string().min(1).max(255),
        size: z.number().int().positive().max(maxImageBytes),
        sha256: z.string().regex(/^[a-f0-9]{64}$/u),
      }),
    )
    .min(1)
    .max(maxImageSessionFiles),
});
/** Parsed manifest used to reserve and upload session files. */
export type UploadManifest = z.infer<typeof uploadManifestSchema>;
/** One-hour lifetime for an incomplete upload session and its path reservations. */
export const uploadSessionLifetimeMs = 60 * 60 * 1000;
/** Persisted attachment kinds accepted by file deletion. */
export const fileTypes = [
  "maker_image",
  "product_image",
  "collection_image",
  "collection_item_image",
  "resource_image",
  "resource_file",
] as const;
/** Persisted attachment kind accepted by file deletion. */
export type FileType = (typeof fileTypes)[number];
/** Stored upload-session row. */
type Session = typeof schema.uploadSession.$inferSelect;

/**
 * Creates resumable upload-session operations. Services own authorization,
 * database records, path reservations, completion, and deferred deletion;
 * `UploadStorage` owns validated object keys and Bunny I/O.
 *
 * @param input - Storage service dependencies.
 * @returns Configured storage service.
 */
export function createStorageService(input: {
  /** Shared audit service. */
  audit?: AuditService;
  /** Application database. */
  db: Database;
  /** Object storage implementation. */
  storage: UploadStorage;
  /** Application logger. */
  logger: Logger;
  /**
   * Gets the current time.
   *
   * @returns Current time.
   */
  now?: () => Date;
  /**
   * Generates an upload identifier.
   *
   * @returns New identifier.
   */
  randomUUID?: () => string;
}) {
  const { audit, db, storage, logger } = input;
  const now = input.now ?? (() => new Date());
  const uuid = input.randomUUID ?? (() => crypto.randomUUID());
  const service = {
    /**
     * Creates a one-hour upload session. Reserved object paths remain
     * unavailable until completion or successful expiry cleanup.
     *
     * @param value - Untrusted upload manifest.
     * @param actor - Uploading actor.
     * @param attributes - Mutable log attributes.
     * @returns Reserved upload session.
     * @rejects When validation, authorization, reservation, audit, or persistence fails.
     */
    async create(value: unknown, actor: UploadActor, attributes: LogContext) {
      const parsed = uploadManifestSchema.safeParse(value);
      if (!parsed.success) throw new UploadSessionError("invalid_request", 400);
      const manifest = parsed.data;
      attributes.targetType = manifest.target.type;
      Object.assign(attributes, fileCounts(manifest.files));
      const resource =
        manifest.target.type === "resource"
          ? resourcePayload(manifest.payload)
          : null;
      const catalog =
        manifest.target.type === "resource"
          ? null
          : catalogUploadPayload(manifest.payload, manifest.target.type);
      const payload = resource ?? catalog;
      validateManifest(manifest, resource?.operation);
      // A logo replaces one image, so its upload holds exactly one.
      if (catalog?.kind && manifest.files.length !== 1)
        throw new UploadSessionError("invalid_request", 400);
      return db.transaction(async (tx) => {
        let targetId = manifest.target.id;
        const isCreate = resource?.operation === "create";
        if (isCreate) {
          const reserved = await tx.execute<{
            /** Resource identifier reserved from the database sequence. */
            id: number;
          }>(
            sql`select nextval(pg_get_serial_sequence('resources','id'))::bigint as id`,
          );
          targetId = Number(reserved.rows[0]?.id);
        }
        if (!targetId || !Number.isSafeInteger(targetId))
          throw new UploadSessionError("invalid_request", 400);
        const target: UploadTarget = {
          type: manifest.target.type,
          id: targetId,
        };
        await lockTarget(tx, target);
        if (!isCreate) await assertCanEditTarget(tx, target, actor);
        if (resource?.operation === "version" && audit) {
          resourceAuditAuthorization(
            actor,
            await loadResourceAuditContext(tx, actor, target.id),
            resource.reason,
          );
        }
        await assertMaterialScope(tx, target, catalog?.materialSpecificId);
        await assertNoDuplicateImages(
          tx,
          target,
          manifest.files,
          catalog?.materialSpecificId,
        );
        let version: number | null = null;
        if (resource) {
          const pending = await tx
            .select({ id: schema.uploadSession.id })
            .from(schema.uploadSession)
            .where(
              and(
                eq(schema.uploadSession.targetType, "resource"),
                eq(schema.uploadSession.targetId, targetId),
                isNull(schema.uploadSession.completedAt),
              ),
            )
            .limit(1);
          if (pending.length)
            throw new UploadSessionError("upload_in_progress", 409);
          const versions = await tx.execute<{
            /** Next sequential version number for the resource. */
            version: number;
          }>(
            sql`select coalesce(max(version),0)::int + 1 as version from resource_versions where resource_id = ${targetId}`,
          );
          version = versions.rows[0]?.version ?? 1;
        }
        const id = uuid(),
          expiresAt = new Date(now().getTime() + uploadSessionLifetimeMs);
        attributes.sessionIdHash = hashLogIdentifier(id);
        const positions = { image: 0, file: 0 };
        const files = manifest.files.map((file) => {
          const fileId = uuid();
          try {
            return {
              ...file,
              id: fileId,
              sessionId: id,
              position: positions[file.kind]++,
              ...(file.kind === "image"
                ? storage.createImageTarget(file, {
                    entity:
                      target.type === "resource"
                        ? "resources"
                        : imageTargets[target.type].entity,
                    entityId: targetId,
                    ...(target.type === "material"
                      ? { name: `${file.sha256}-${fileId}` }
                      : {}),
                  })
                : storage.createFileTarget(file, {
                    resourceId: targetId,
                    version: version ?? 1,
                  })),
            };
          } catch {
            throw new UploadSessionError("invalid_request", 400);
          }
        });
        for (const file of [...files].sort((a, b) =>
          a.objectPath.localeCompare(b.objectPath),
        )) {
          await assertNotPendingDeletion(tx, file.objectPath);
          const reserved = await tx
            .select({ id: schema.uploadFile.id })
            .from(schema.uploadFile)
            .where(eq(schema.uploadFile.objectPath, file.objectPath))
            .limit(1);
          if (reserved.length || (await objectIsAttached(tx, file.objectPath)))
            throw new UploadSessionError("duplicate_active", 409);
        }
        await tx.insert(schema.uploadSession).values({
          id,
          uploaderClerkId: actor.clerkId,
          targetType: target.type,
          targetId,
          reservedResourceId: isCreate ? targetId : null,
          reservedVersion: version,
          payload: payload ?? null,
          expiresAt,
        });
        await tx.insert(schema.uploadFile).values(files);
        return {
          id,
          expiresAt: expiresAt.toISOString(),
          uploads: files.map(({ id, kind, fileName, contentType, size }) => ({
            id,
            kind,
            fileName,
            contentType,
            size,
          })),
        };
      });
    },
    /**
     * Validates and stores one file reserved by an upload session.
     *
     * Repeated uploads of an already stored file complete without another write.
     *
     * @param sessionId - Upload session UUID.
     * @param fileId - Reserved upload file UUID.
     * @param actor - Actor who owns the session.
     * @param request - Request carrying the exact declared bytes and content headers.
     * @param attributes - Mutable log attributes populated by the operation.
     * @returns Promise that resolves after the file is stored or found already uploaded.
     * @rejects When database access, hashing, or storage fails, or the session, request metadata, or digest is invalid.
     */
    async upload(
      sessionId: string,
      fileId: string,
      actor: UploadActor,
      request: Request,
      attributes: LogContext,
    ) {
      // ponytail: hold the per-session lock through bounded I/O; use durable
      // in-flight claims if transaction duration becomes a bottleneck.
      return db.transaction(async (tx) => {
        const session = await loadSession(tx, sessionId, actor.clerkId);
        attributes.targetType = session.targetType;
        if (session.completedAt) return;
        if (session.expiresAt <= now())
          throw new UploadSessionError("session_expired", 409);
        if (!session.reservedResourceId)
          await assertCanEditTarget(
            tx,
            { type: session.targetType, id: session.targetId },
            actor,
          );
        const [file] = await tx
          .select()
          .from(schema.uploadFile)
          .where(
            and(
              eq(schema.uploadFile.sessionId, sessionId),
              eq(schema.uploadFile.id, fileId),
            ),
          );
        if (!file) throw new UploadSessionError("session_not_found", 404);
        attributes.fileType =
          file.kind === "file"
            ? "resource_file"
            : `${session.targetType}_image`;
        attributes.fileCount = 1;
        if (file.uploadedAt) return;
        const header = request.headers.get("content-length"),
          length = header === null ? NaN : Number(header);
        if (!Number.isSafeInteger(length) || length <= 0)
          throw new UploadSessionError("content_length_required", 411);
        if (
          length !== file.size ||
          request.headers.get("content-type") !== file.contentType ||
          !request.body
        )
          throw new UploadSessionError("content_length_mismatch", 400);
        let bytes: Uint8Array;
        try {
          bytes = await readBodyWithLimit(
            new Response(request.body),
            length,
            AbortSignal.timeout(storageFetchTimeoutMs),
          );
          if (bytes.length !== length) throw new Error("length");
        } catch {
          throw new UploadSessionError("content_length_mismatch", 400);
        }
        if ((await sha256(bytes)) !== file.sha256)
          throw new UploadSessionError("hash_mismatch", 400);
        try {
          const args = {
            contentLength: length,
            contentType: file.contentType,
            objectPath: file.objectPath,
          };
          if (file.kind === "image")
            await storage.putImage({ ...args, body: bytes });
          else {
            const body = new Response(new Uint8Array(bytes)).body;
            if (!body) throw new Error("Response body is missing.");
            await storage.putFile({ ...args, body });
          }
        } catch {
          throw new UploadSessionError("upload_failed", 502);
        }
        await tx
          .update(schema.uploadFile)
          .set({ uploadedAt: now() })
          .where(eq(schema.uploadFile.id, fileId));
      });
    },
    /**
     * Completes an uploaded session atomically. Retrying a completed session
     * returns its recorded identity without writing another object or record.
     *
     * @param sessionId - Upload session identifier.
     * @param actor - Uploading actor.
     * @param attributes - Mutable log attributes.
     * @returns Completed upload identity.
     * @rejects When the session is invalid or incomplete, authorization fails, or persistence or audit fails.
     */
    async completeUpload(
      sessionId: string,
      actor: UploadActor,
      attributes: LogContext,
    ) {
      return db.transaction(async (tx) => {
        const session = await loadSession(tx, sessionId, actor.clerkId);
        attributes.targetType = session.targetType;
        if (session.completedAt) {
          attributes.alreadyCompleted = true;
          return completion(session);
        }
        if (session.expiresAt <= now())
          throw new UploadSessionError("session_expired", 409);
        const target: UploadTarget = {
          type: session.targetType,
          id: session.targetId,
        };
        await lockTarget(tx, target);
        const files = await tx
          .select()
          .from(schema.uploadFile)
          .where(eq(schema.uploadFile.sessionId, sessionId))
          .orderBy(schema.uploadFile.position);
        Object.assign(attributes, fileCounts(files));
        if (!files.length || files.some((file) => !file.uploadedAt))
          throw new UploadSessionError("uploads_incomplete", 409);
        if (target.type === "resource") {
          const payload = resourcePayload(session.payload);
          if (payload.operation === "create") {
            if (
              !(await completeResource(tx, sessionId, actor.clerkId, payload))
            )
              throw new UploadSessionError("uploads_incomplete", 409);
            if (audit) {
              const context = await loadResourceAuditContext(
                tx,
                actor,
                target.id,
              );
              await writeResourceAudit(audit, tx, {
                actor,
                after: context.state,
                context,
                definition: resourceAudit.created,
                targetId: target.id,
              });
            }
          } else {
            await assertCanEditTarget(tx, target, actor);
            const context = audit
              ? await loadResourceAuditContext(tx, actor, target.id)
              : undefined;
            if (!(await completeVersion(tx, sessionId, actor.clerkId)))
              throw new UploadSessionError("uploads_incomplete", 409);
            if (audit && context) {
              const after = await loadResourceAuditContext(
                tx,
                actor,
                target.id,
              );
              await writeResourceAudit(audit, tx, {
                actor,
                after: after.state,
                before: context.state,
                context,
                definition: resourceAudit.versionAdded,
                reason: payload.reason,
                targetId: target.id,
              });
            }
          }
        } else {
          const collectionContext = await collectionTargetContext(tx, target);
          const productContext = await productTargetContext(tx, target);
          const materialContext = await materialTargetContext(tx, target);
          const makerContext = await makerTargetContext(tx, target);
          const before = await collectionTargetImageState(tx, target);
          const catalog = catalogUploadPayload(session.payload, target.type);
          const replacedLogoIds = await attachImages(tx, {
            target,
            files,
            actor,
            logo:
              catalog?.kind && catalog.width && catalog.height
                ? {
                    height: catalog.height,
                    kind: catalog.kind,
                    width: catalog.width,
                  }
                : undefined,
            materialSpecificId: catalog?.materialSpecificId,
          });
          if (
            collectionContext ||
            productContext ||
            materialContext ||
            makerContext
          ) {
            if (!audit) throw new Error("Collection audit is not configured.");
            const [actorUser] = await tx
              .select({ id: schema.user.id, username: schema.user.username })
              .from(schema.user)
              .where(eq(schema.user.clerkId, actor.clerkId))
              .limit(1);
            if (!actorUser) throw new Error("Image target does not exist.");
            const reason = catalogUploadPayload(
              session.payload,
              target.type,
            )?.reason;
            const after = await collectionTargetImageState(tx, target);
            if (collectionContext) {
              await writeCollectionAudit(audit, tx, {
                actor,
                actorUser,
                after,
                before,
                definition:
                  target.type === "collection_item"
                    ? collectionAudit.imageAdded
                    : before.currentImageId === null
                      ? collectionAudit.coverAdded
                      : collectionAudit.coverReplaced,
                ownerUserId: collectionContext.ownerUserId,
                reason,
                targetId: target.id,
              });
            } else if (productContext) {
              await writeProductAudit(audit, tx, {
                actor,
                actorUser,
                after,
                before,
                definition: productAudit.imageAdded,
                ownerClerkId: productContext.ownerClerkId,
                ownerUserId: productContext.ownerUserId,
                reason,
                targetId: target.id,
              });
            } else if (materialContext) {
              await writeProductAdminAudit(audit, tx, {
                actor,
                actorUser,
                after,
                before,
                definition: productAudit.materialImageAdded,
                targetId: materialContext.materialId,
              });
            } else if (makerContext) {
              await writeProductAdminAudit(audit, tx, {
                actor,
                actorUser,
                after,
                before,
                definition: productAudit.makerImageAdded,
                reason,
                targetId: target.id,
              });
              // The new logo retired its theme's previous logo.
              for (const imageId of replacedLogoIds)
                await writeProductAdminAudit(audit, tx, {
                  actor,
                  actorUser,
                  after: { deleted: true, imageId },
                  before: { deleted: false, imageId },
                  definition: productAudit.makerImageDeleted,
                  reason,
                  targetId: target.id,
                });
            }
          }
        }
        await tx
          .update(schema.uploadSession)
          .set({ completedAt: now() })
          .where(eq(schema.uploadSession.id, sessionId));
        // Completed sessions retain their result for retries; release path reservations.
        await tx
          .delete(schema.uploadFile)
          .where(eq(schema.uploadFile.sessionId, sessionId));
        return completion(session);
      });
    },
    /**
     * Removes expired sessions and any unattached uploaded objects, releasing
     * their path reservations only after successful cleanup.
     *
     * Individual session failures are logged and left for a later retry.
     *
     * @param attributes - Mutable aggregate cleanup counts for logging.
     * @returns Number of expired sessions removed.
     * @rejects When session discovery, deferred-deletion cleanup, or retry logging fails.
     */
    async cleanupExpired(attributes: LogContext) {
      const sessions = await db
        .select({ id: schema.uploadSession.id })
        .from(schema.uploadSession)
        .where(lt(schema.uploadSession.expiresAt, now()));
      attributes.sessionCount = sessions.length;
      attributes.removedSessionCount = 0;
      attributes.failedSessionCount = 0;
      let removed = 0,
        failed = 0;
      for (const { id } of sessions) {
        const sessionAttributes: LogContext = {
          sessionIdHash: hashLogIdentifier(id),
        };
        try {
          const didRemove = await db.transaction(async (tx) => {
            const [session] = await tx
              .select()
              .from(schema.uploadSession)
              .where(
                and(
                  eq(schema.uploadSession.id, id),
                  lt(schema.uploadSession.expiresAt, now()),
                ),
              )
              .for("update");
            if (!session) return;
            sessionAttributes.targetType = session.targetType;
            const files = await tx
              .select()
              .from(schema.uploadFile)
              .where(eq(schema.uploadFile.sessionId, id));
            Object.assign(sessionAttributes, fileCounts(files));
            if (!session.completedAt)
              for (const file of [...files].sort((a, b) =>
                a.objectPath.localeCompare(b.objectPath),
              )) {
                await lockObjectPath(tx, file.objectPath);
                if (!(await objectIsAttached(tx, file.objectPath)))
                  await storage.delete(file.objectPath);
              }
            await tx
              .delete(schema.uploadSession)
              .where(eq(schema.uploadSession.id, id));
            return true;
          });
          if (didRemove) attributes.removedSessionCount = ++removed;
        } catch {
          attributes.failedSessionCount = ++failed;
          logger.warn(loggerMessages.database.storage.cleanupRetry, {
            attributes: sessionAttributes,
          });
        }
      }
      await cleanupObjectDeletions(db, storage, logger);
      return removed;
    },
    /**
     * Captures the initial sorted set of account-owned object paths for resumable erasure.
     *
     * Existing snapshots are preserved for idempotent retries.
     *
     * @param requestId - Erasure request identifier.
     * @param targetClerkId - Clerk identifier of the account being erased.
     * @rejects When the request is missing or snapshot persistence fails.
     */
    async snapshotErasureTargets(requestId: string, targetClerkId: string) {
      await db.transaction(async (tx) => {
        const request = await tx.execute<{
          /** Existing path snapshot, or `null` before capture. */
          storageTargets: string[] | null;
        }>(
          sql`select storage_targets as "storageTargets" from erasure_request
            where id = ${requestId} and target_clerk_id = ${targetClerkId}
            for update`,
        );
        const current = request.rows[0];
        if (!current) throw new Error("Erasure request target was not found.");
        if (current.storageTargets !== null) return;
        const targets = await tx.execute<{
          /** Account-owned object path included in the snapshot. */
          objectPath: string;
        }>(sql`
          select distinct owned.object_path as "objectPath" from (
            select collection_image.object_path
            from collection_image
            join user_collection on user_collection.id = collection_image.collection_id
            join users on users.id = user_collection.owner_id
            where users.clerk_id = ${targetClerkId}
            union all
            select collection_item_image.object_path
            from collection_item_image
            join collection_item on collection_item.id = collection_item_image.collection_item_id
            join users on users.id = collection_item.owner_id
            where users.clerk_id = ${targetClerkId}
            union all
            select resource_images.object_path
            from resource_images
            join resources on resources.id = resource_images.resource_id
            where resources.uploader_clerk_id = ${targetClerkId}
            union all
            select resource_files.object_path
            from resource_files
            join resource_versions on resource_versions.id = resource_files.version_id
            join resources on resources.id = resource_versions.resource_id
            where resources.uploader_clerk_id = ${targetClerkId}
            union all
            select resource_versions.object_path
            from resource_versions
            join resources on resources.id = resource_versions.resource_id
            where resources.uploader_clerk_id = ${targetClerkId}
              and resource_versions.object_path is not null
            union all
            select resource_versions.archive_object_path
            from resource_versions
            join resources on resources.id = resource_versions.resource_id
            where resources.uploader_clerk_id = ${targetClerkId}
              and resource_versions.archive_object_path is not null
            union all
            select upload_file.object_path
            from upload_file
            join upload_session on upload_session.id = upload_file.session_id
            where upload_session.uploader_clerk_id = ${targetClerkId}
              and upload_session.target_type <> 'product'
            union all
            select storage_object_deletion.object_path
            from storage_object_deletion
            where storage_object_deletion.owner_clerk_id = ${targetClerkId}
          ) owned order by owned.object_path`);
        await tx
          .update(schema.erasureRequest)
          .set({
            storageTargets: targets.rows.map(({ objectPath }) => objectPath),
            updatedAt: now(),
          })
          .where(eq(schema.erasureRequest.id, requestId));
      });
    },
    /**
     * Erases captured account objects that have no surviving protected reference.
     *
     * Each erased path is removed from the request snapshot for resumable retries.
     *
     * @param requestId - Erasure request identifier.
     * @param targetClerkId - Clerk identifier of the account being erased.
     * @returns Known provider-retention exceptions with their expiration times.
     * @rejects When erasure readiness, snapshot lookup, object erasure, or persistence fails.
     */
    async eraseAccountObjects(requestId: string, targetClerkId: string) {
      await storage.assertErasureReady();
      const request = await db.execute<{
        /** Captured object paths, or `null` before snapshotting. */
        storageTargets: string[] | null;
      }>(
        sql`select storage_targets as "storageTargets" from erasure_request
          where id = ${requestId} and target_clerk_id = ${targetClerkId}`,
      );
      const targets = request.rows[0]?.storageTargets;
      if (!targets)
        throw new Error("Erasure storage targets have not been captured.");

      for (const objectPath of targets) {
        await db.transaction(async (tx) => {
          await lockObjectPath(tx, objectPath);
          const current = await tx.execute<{
            /** Remaining captured paths for the erasure request. */
            storageTargets: string[];
          }>(
            sql`select storage_targets as "storageTargets" from erasure_request
              where id = ${requestId} and target_clerk_id = ${targetClerkId}
              for update`,
          );
          if (!current.rows[0]?.storageTargets.includes(objectPath)) return;
          if (!(await hasSurvivingReference(tx, objectPath, targetClerkId)))
            await storage.erase(objectPath);
          await tx.execute(
            sql`delete from storage_object_deletion where object_path = ${objectPath}`,
          );
          await tx.execute(sql`update erasure_request
            set storage_targets = array_remove(storage_targets, ${objectPath}),
                updated_at = ${now()}
            where id = ${requestId}`);
        });
      }

      const completedAt = now();
      return {
        exceptions: [
          {
            code: "bunny_cache_30_days",
            expiresAt: new Date(
              completedAt.getTime() + 30 * 24 * 60 * 60 * 1000,
            ).toISOString(),
          },
          {
            code: "bunny_logs_3_days",
            expiresAt: new Date(
              completedAt.getTime() + 3 * 24 * 60 * 60 * 1000,
            ).toISOString(),
          },
        ],
      };
    },
    /**
     * Removes an authorized attachment and queues its object for deletion.
     *
     * The final resource file or image cannot be removed. Deleting a current
     * collection cover promotes the latest remaining image, or leaves the
     * collection without a cover when none remains.
     *
     * @param input - Attachment identity, requesting actor, and optional audit reason.
     * @param attributes - Mutable log attributes populated by the operation.
     * @rejects When database, audit, or retry logging fails; input or access is invalid; or removal would violate resource requirements.
     */
    async deleteFile(
      {
        fileType,
        fileId,
        actor,
        reason,
      }: {
        /** Persisted attachment kind. */
        fileType: FileType;
        /** Attachment record identifier. */
        fileId: number;
        /** Actor requesting deletion. */
        actor: UploadActor;
        /** Required reason for audited administrative changes. */
        reason?: string;
      },
      attributes: LogContext,
    ) {
      if (
        !fileTypes.includes(fileType) ||
        !Number.isSafeInteger(fileId) ||
        fileId <= 0
      )
        throw new UploadSessionError("invalid_request", 400);
      const mapping = fileRecords[fileType];
      attributes.fileType = fileType;
      attributes.targetType = mapping.targetType;
      attributes.fileIdHash = hashLogIdentifier(String(fileId));
      attributes.fileCount = 1;
      const objectPath = await db.transaction(async (tx) => {
        const result = await tx.execute<{
          /** Entity that owns the attachment. */
          targetId: number;
          /** Object-storage path queued after the record is removed. */
          objectPath: string;
          /** Owning resource version for resource files. */
          versionId: number;
          /** Whether this image is the current collection cover. */
          isCurrent: boolean;
        }>(
          fileType === "resource_file"
            ? sql`select v.resource_id as "targetId", f.object_path as "objectPath", f.version_id as "versionId", false as "isCurrent" from resource_files f join resource_versions v on v.id = f.version_id where f.id = ${fileId}`
            : sql`select ${sql.identifier(mapping.column)} as "targetId", object_path as "objectPath", 0 as "versionId", ${fileType === "collection_image" ? sql`is_current` : sql`false`} as "isCurrent" from ${sql.identifier(mapping.table)} where id = ${fileId}`,
        );
        const file = result.rows[0];
        if (!file) throw new UploadSessionError("session_not_found", 404);
        const target: UploadTarget = {
          type: mapping.targetType,
          id: Number(file.targetId),
        };
        await lockTarget(tx, target);
        await assertCanEditTarget(tx, target, actor);
        // Re-read under the target lock so concurrent cover selection/deletions cannot bypass the rules.
        const current = await tx.execute<{
          /** Whether the locked image remains the current collection cover. */
          isCurrent: boolean;
        }>(
          sql`select ${fileType === "collection_image" ? sql`is_current` : sql`false`} as "isCurrent" from ${sql.identifier(mapping.table)} where id = ${fileId} for update`,
        );
        if (!current.rows.length)
          throw new UploadSessionError("session_not_found", 404);
        const replacement = current.rows[0]?.isCurrent
          ? await tx.execute<{
              /** Replacement collection cover identifier. */
              id: number;
            }>(
              sql`select id from collection_image where collection_id = ${file.targetId} and id <> ${fileId} order by position desc, id desc limit 1`,
            )
          : null;
        if (fileType === "resource_image" || fileType === "resource_file") {
          const count = await tx.execute<{
            /** Number of files or images remaining on the resource version. */
            count: number;
          }>(
            sql`select count(*)::int as count from ${sql.identifier(mapping.table)} where ${sql.identifier(mapping.column)} = ${fileType === "resource_file" ? file.versionId : file.targetId}`,
          );
          if ((count.rows[0]?.count ?? 0) <= 1)
            throw new UploadSessionError("invalid_request", 400);
        }
        await queueObjectDeletions(tx, [file.objectPath]);
        await tx.execute(
          sql`delete from ${sql.identifier(mapping.table)} where id = ${fileId}`,
        );
        if (replacement?.rows[0])
          await tx.execute(
            sql`update collection_image set is_current = true where id = ${replacement.rows[0].id}`,
          );
        if (fileType === "collection_image") {
          await tx.execute(
            sql`update user_collection set updated_at = now() where id = ${file.targetId}`,
          );
          if (!audit) throw new Error("Collection audit is not configured.");
          const [actorUser] = await tx
            .select({ id: schema.user.id, username: schema.user.username })
            .from(schema.user)
            .where(eq(schema.user.clerkId, actor.clerkId))
            .limit(1);
          const context = await collectionTargetContext(tx, target);
          if (!actorUser || !context)
            throw new UploadSessionError("session_not_found", 404);
          await writeCollectionAudit(audit, tx, {
            actor,
            actorUser,
            after: { deleted: true, imageId: fileId },
            before: { deleted: false, imageId: fileId },
            definition: collectionAudit.coverDeleted,
            ownerUserId: context.ownerUserId,
            reason,
            targetId: target.id,
          });
        }
        return file.objectPath;
      });
      await cleanupObjectDeletions(db, storage, logger, [objectPath]);
    },
  };
  return {
    snapshotErasureTargets: service.snapshotErasureTargets,
    eraseAccountObjects: service.eraseAccountObjects,
    /**
     * Creates a logged upload session.
     *
     * @param value - Untrusted upload manifest.
     * @param actor - Actor reserving the upload.
     * @returns Reserved session and ordered file upload descriptors.
     * @rejects When validation, authorization, reservation, audit, or logging fails.
     */
    create: (value: unknown, actor: UploadActor) => {
      const attributes = actorAttributes(actor);
      return loggedMutation(
        logger,
        loggerMessages.database.storage.create,
        () => service.create(value, actor, attributes),
        { attributes },
      );
    },
    /**
     * Stores one file through a logged upload operation.
     *
     * @param sessionId - Upload session UUID.
     * @param fileId - Reserved upload file UUID.
     * @param actor - Actor who owns the session.
     * @param request - Request containing the upload bytes and content headers.
     * @returns Promise that resolves after the file is stored or found already uploaded.
     * @rejects When validation, authorization, storage, persistence, or logging fails.
     */
    upload: (
      sessionId: string,
      fileId: string,
      actor: UploadActor,
      request: Request,
    ) => {
      const attributes = actorAttributes(actor, sessionId);
      attributes.fileIdHash = hashLogIdentifier(fileId);
      return loggedMutation(
        logger,
        loggerMessages.database.storage.upload,
        () => service.upload(sessionId, fileId, actor, request, attributes),
        { attributes },
      );
    },
    /**
     * Completes a logged upload session.
     *
     * @param sessionId - Upload session UUID.
     * @param actor - Actor who owns the session.
     * @returns Completed target identity; retries return the original identity.
     * @rejects When validation, authorization, persistence, audit, or logging fails.
     */
    completeUpload: (sessionId: string, actor: UploadActor) => {
      const attributes = actorAttributes(actor, sessionId);
      return loggedMutation(
        logger,
        loggerMessages.database.storage.completeUpload,
        () => service.completeUpload(sessionId, actor, attributes),
        { attributes },
      );
    },
    /**
     * Deletes an attachment through a logged mutation.
     *
     * @param input - Attachment identity, requesting actor, and optional audit reason.
     * @returns Promise that resolves after the attachment is removed and cleanup is attempted.
     * @rejects When validation, authorization, persistence, audit, or logging fails.
     */
    deleteFile: (input: Parameters<typeof service.deleteFile>[0]) => {
      const attributes = actorAttributes(input.actor);
      return loggedMutation(
        logger,
        loggerMessages.database.storage.deleteFile,
        () => service.deleteFile(input, attributes),
        { attributes },
      );
    },
    /**
     * Runs logged cleanup for expired upload sessions and queued objects.
     *
     * @returns Number of expired sessions removed.
     * @rejects When cleanup or logging fails.
     */
    cleanupExpired: () => {
      const attributes: LogContext = {};
      return loggedMutation(
        logger,
        loggerMessages.database.storage.cleanupExpired,
        () => service.cleanupExpired(attributes),
        { attributes },
      );
    },
  };
}

/**
 * Validates and normalizes an optional catalog-image audit reason.
 *
 * @param value - Untrusted upload payload.
 * @param targetType - Target kind used to reject misplaced material scope.
 * @returns Trimmed reason object, or `null` when no non-empty reason is supplied.
 * @throws {UploadSessionError} When the payload shape or reason is invalid.
 */
function catalogUploadPayload(
  value: unknown,
  targetType: UploadTarget["type"],
): {
  /** Administrative reason for the operation. */
  reason?: string;
  /** Optional material-specific scope preserved through session completion. */
  materialSpecificId?: number | null;
  /** For a maker logo: which theme it is for. */
  kind?: MakerLogoUpload["kind"];
  /** For a maker logo: pixel width. */
  width?: number;
  /** For a maker logo: pixel height. */
  height?: number;
} | null {
  if (value === undefined || value === null) return null;
  const size = z.number().int().positive().max(20_000).optional();
  const parsed = z
    .object({
      reason: z.string().trim().max(1000).optional(),
      materialSpecificId: z.number().int().positive().nullable().optional(),
      kind: z.enum(["logo_light", "logo_dark"]).optional(),
      width: size,
      height: size,
    })
    .strict()
    .safeParse(value);
  if (
    !parsed.success ||
    (targetType !== "material" && parsed.data.materialSpecificId !== undefined)
  )
    throw new UploadSessionError("invalid_request", 400);
  const { height, kind, width } = parsed.data;
  // A size only comes with a logo kind, and a logo kind only with a size, on a maker.
  if (
    (kind === undefined) !== (width === undefined) ||
    (kind === undefined) !== (height === undefined) ||
    (kind && targetType !== "maker")
  )
    throw new UploadSessionError("invalid_request", 400);
  return parsed.data;
}

/**
 * Loads the owner needed to audit collection or collection-item image changes.
 *
 * @param db - Application database.
 * @param target - Upload target to inspect.
 * @returns Owner context, or `null` for other target types or missing targets.
 * @rejects When the context query fails.
 */
async function collectionTargetContext(
  db: Pick<Database, "select">,
  target: UploadTarget,
): Promise<{
  /** Database user that owns the collection or item. */
  ownerUserId: number;
} | null> {
  if (target.type === "collection") {
    const [row] = await db
      .select({ ownerUserId: schema.userCollection.ownerId })
      .from(schema.userCollection)
      .where(eq(schema.userCollection.id, target.id))
      .limit(1);
    return row ?? null;
  }
  if (target.type === "collection_item") {
    const [row] = await db
      .select({ ownerUserId: schema.collectionItem.ownerId })
      .from(schema.collectionItem)
      .where(eq(schema.collectionItem.id, target.id))
      .limit(1);
    return row ?? null;
  }
  return null;
}

/**
 * Loads owner identities needed to audit product-image changes.
 *
 * @param db - Application database.
 * @param target - Upload target to inspect.
 * @returns Product owner context, whose Clerk or database user identity may be `null`, or `null` for non-product or missing targets.
 * @rejects When the context query fails.
 */
async function productTargetContext(
  db: Pick<Database, "select">,
  target: UploadTarget,
) {
  if (target.type !== "product") return null;
  const [row] = await db
    .select({
      ownerClerkId: schema.product.ownerClerkId,
      ownerUserId: schema.user.id,
    })
    .from(schema.product)
    .leftJoin(schema.user, eq(schema.product.ownerClerkId, schema.user.clerkId))
    .where(eq(schema.product.id, target.id))
    .limit(1);
  return row ?? null;
}

/**
 * Loads a material target for administrative image auditing.
 *
 * @param db - Application database.
 * @param target - Upload target to inspect.
 * @returns Material context, or `null` for other or missing targets.
 * @rejects When the context query fails.
 */
async function materialTargetContext(
  db: Pick<Database, "select">,
  target: UploadTarget,
) {
  if (target.type !== "material") return null;
  const [row] = await db
    .select({ materialId: schema.material.id })
    .from(schema.material)
    .where(eq(schema.material.id, target.id))
    .limit(1);
  return row ?? null;
}

/**
 * Confirms that an upload target is an existing maker profile.
 *
 * @param db - Application database.
 * @param target - Upload target to inspect.
 * @returns Maker context, or `null` for other or missing targets.
 * @rejects When the context query fails.
 */
async function makerTargetContext(
  db: Pick<Database, "select">,
  target: UploadTarget,
) {
  if (target.type !== "maker") return null;
  const [row] = await db
    .select({ id: schema.maker.id })
    .from(schema.maker)
    .where(eq(schema.maker.id, target.id))
    .limit(1);
  return row ?? null;
}

/**
 * Captures image identifiers and current-cover state for an upload target.
 *
 * @param db - Application database.
 * @param target - Upload target whose image state is read.
 * @returns Audit snapshot; `currentImageId` is `null` when no collection cover is selected or the target is not a collection.
 * @rejects When image lookup fails.
 */
async function collectionTargetImageState(
  db: Pick<Database, "select">,
  target: UploadTarget,
): Promise<AuditJsonObject> {
  if (target.type === "maker") {
    const images = await db
      .select({ id: schema.makerImage.id })
      .from(schema.makerImage)
      .where(eq(schema.makerImage.makerId, target.id));
    return { currentImageId: null, imageIds: images.map(({ id }) => id) };
  }
  if (target.type === "collection") {
    const images = await db
      .select({
        id: schema.collectionImage.id,
        isCurrent: schema.collectionImage.isCurrent,
      })
      .from(schema.collectionImage)
      .where(eq(schema.collectionImage.collectionId, target.id));
    return {
      currentImageId: images.find(({ isCurrent }) => isCurrent)?.id ?? null,
      imageIds: images.map(({ id }) => id),
    };
  }
  if (target.type === "collection_item") {
    const images = await db
      .select({ id: schema.collectionItemImage.id })
      .from(schema.collectionItemImage)
      .where(eq(schema.collectionItemImage.collectionItemId, target.id));
    return { currentImageId: null, imageIds: images.map(({ id }) => id) };
  }
  if (target.type === "product") {
    const images = await db
      .select({ id: schema.productImage.id })
      .from(schema.productImage)
      .where(eq(schema.productImage.productId, target.id));
    return { currentImageId: null, imageIds: images.map(({ id }) => id) };
  }
  if (target.type === "material") {
    const images = await db
      .select({
        id: schema.materialImage.id,
        materialId: schema.materialImage.materialId,
        materialSpecificId: schema.materialImage.materialSpecificId,
      })
      .from(schema.materialImage)
      .where(eq(schema.materialImage.materialId, target.id));
    return {
      currentImageId: null,
      imageIds: images.map(({ id }) => id),
      materialScopes: images,
    };
  }
  return { currentImageId: null, imageIds: [] };
}

/**
 * Checks whether an object remains referenced outside the erased account.
 *
 * @param db - Application database.
 * @param objectPath - Captured object-storage path.
 * @param targetClerkId - Clerk identifier of the account being erased.
 * @returns Whether a protected product or another account still references the path.
 * @rejects When the reference query fails.
 */
async function hasSurvivingReference(
  db: Parameters<typeof objectIsAttached>[0],
  objectPath: string,
  targetClerkId: string,
) {
  const result = await db.execute(sql`
    select 1 from (
      select maker_image.object_path, null::text as owner_clerk_id,
        true as protected
      from maker_image
      union all
      select product_image.object_path, null::text as owner_clerk_id,
        true as protected
      from product_image
      union all
      select material_image.object_path, null::text as owner_clerk_id,
        true as protected
      from material_image
      union all
      select collection_image.object_path, users.clerk_id, false
      from collection_image
      join user_collection on user_collection.id = collection_image.collection_id
      join users on users.id = user_collection.owner_id
      union all
      select collection_item_image.object_path, users.clerk_id, false
      from collection_item_image
      join collection_item on collection_item.id = collection_item_image.collection_item_id
      join users on users.id = collection_item.owner_id
      union all
      select resource_images.object_path, resources.uploader_clerk_id, false
      from resource_images join resources on resources.id = resource_images.resource_id
      union all
      select resource_files.object_path, resources.uploader_clerk_id, false
      from resource_files
      join resource_versions on resource_versions.id = resource_files.version_id
      join resources on resources.id = resource_versions.resource_id
      union all
      select resource_versions.object_path, resources.uploader_clerk_id, false
      from resource_versions join resources on resources.id = resource_versions.resource_id
      where resource_versions.object_path is not null
      union all
      select resource_versions.archive_object_path, resources.uploader_clerk_id, false
      from resource_versions join resources on resources.id = resource_versions.resource_id
      where resource_versions.archive_object_path is not null
      union all
      select upload_file.object_path, upload_session.uploader_clerk_id, false
      from upload_file join upload_session on upload_session.id = upload_file.session_id
    ) surviving
    where surviving.object_path = ${objectPath}
      and (surviving.protected or surviving.owner_clerk_id <> ${targetClerkId})
    limit 1`);
  return result.rows.length > 0;
}
/**
 * Builds privacy-safe logging attributes for an upload actor and session.
 *
 * @param actor - Actor whose Clerk identifier is hashed.
 * @param sessionId - Optional upload session UUID to hash.
 * @returns Structured log attributes without raw identifiers.
 */
function actorAttributes(actor: UploadActor, sessionId?: string): LogContext {
  return {
    actorClerkIdHash: hashLogIdentifier(actor.clerkId),
    ...(sessionId ? { sessionIdHash: hashLogIdentifier(sessionId) } : {}),
  };
}
/**
 * Counts images and resource files in an upload manifest.
 *
 * @param files - Ordered upload entries to count.
 * @returns Total, image, and non-image counts.
 */
function fileCounts(
  files: ReadonlyArray<{
    /** Upload entry kind. */
    kind: "image" | "file";
  }>,
) {
  const imageCount = files.filter((file) => file.kind === "image").length;
  return {
    fileCount: files.length,
    imageCount,
    resourceFileCount: files.length - imageCount,
  };
}
/** Public upload, cleanup, deletion, and erasure operations. */
export type StorageService = ReturnType<typeof createStorageService>;
/**
 * Loads and locks an upload session owned by a Clerk account.
 *
 * @param db - Application database.
 * @param id - Upload session UUID.
 * @param clerkId - Expected owner Clerk identifier.
 * @returns Locked upload-session row.
 * @rejects When session lookup fails or no owned session exists.
 */
async function loadSession(
  db: Pick<Database, "select">,
  id: string,
  clerkId: string,
) {
  const [session] = await db
    .select()
    .from(schema.uploadSession)
    .where(
      and(
        eq(schema.uploadSession.id, id),
        eq(schema.uploadSession.uploaderClerkId, clerkId),
      ),
    )
    .for("update");
  if (!session) throw new UploadSessionError("session_not_found", 404);
  return session;
}
/**
 * Derives the stable completion identity retained for upload retries.
 *
 * @param session - Completed or completing upload-session row.
 * @returns Resource and version identity for resource uploads, otherwise target identity.
 */
function completion(session: Session) {
  return session.targetType === "resource"
    ? { resourceId: session.targetId, version: session.reservedVersion ?? 1 }
    : { targetId: session.targetId };
}
/**
 * Enforces target-specific upload counts, sizes, and uniqueness rules.
 *
 * @param manifest - Parsed upload manifest.
 * @param operation - Resource create or version operation, when applicable.
 * @throws {UploadSessionError} When target shape, limits, digests, or filenames are invalid.
 */
export function validateManifest(
  manifest: UploadManifest,
  operation?: "create" | "version",
) {
  const files = manifest.files.filter((file) => file.kind === "file"),
    images = manifest.files.filter((file) => file.kind === "image");
  const resource = manifest.target.type === "resource";
  if (!resource) catalogUploadPayload(manifest.payload, manifest.target.type);
  if (
    (!resource && (!manifest.target.id || files.length)) ||
    (resource &&
      ((operation === "create" && manifest.target.id !== undefined) ||
        (operation === "version" && (!manifest.target.id || images.length)) ||
        files.length < 1 ||
        files.length > maxResourceFiles ||
        (operation === "create" && images.length < 1) ||
        images.length > maxResourceImages))
  )
    throw new UploadSessionError("invalid_request", 400);
  if (
    files.some((file) => file.size > maxResourceFileBytes) ||
    manifest.files.reduce((sum, file) => sum + file.size, 0) >
      (resource ? maxResourceSessionBytes : maxImageSessionBytes)
  )
    throw new UploadSessionError("invalid_request", 400);
  for (const group of [files, images])
    if (
      new Set(group.map((file) => file.sha256)).size !== group.length ||
      new Set(group.map((file) => file.fileName.toLowerCase())).size !==
        group.length
    )
      throw new UploadSessionError("invalid_request", 400);
}
