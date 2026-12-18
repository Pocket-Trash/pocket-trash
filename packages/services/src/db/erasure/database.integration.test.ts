import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import type { Database } from "@package/database";
import { schema } from "@package/database";
import { createLogger } from "@package/logger";
import { drizzle } from "drizzle-orm/pglite";
import { migrate as migratePglite } from "drizzle-orm/pglite/migrator";
import { describe, expect, it } from "vitest";
import { accountErasureAuditEvents } from "../audit/erasure.js";
import {
  type AuditEventDefinition,
  createAuditService,
} from "../audit/index.js";
import { createErasureService, createErasureSubjectHmac } from "./index.js";

/** Audit definitions used to seed erasure-redaction fixtures. */
const fixtureAuditEvents = [
  {
    action: "test.owner_updated",
    targetType: "test.owner",
    /**
     * Serializes audit data in an integration-test double.
     *
     * @returns Serialized audit value.
     */
    serialize: () => ({ metadata: {} }),
    /**
     * Redacts audit data in an integration-test double.
     *
     * @returns Redacted audit value.
     */
    redact: () => ({ metadata: { redacted: true } }),
  },
  {
    action: "test.admin_updated",
    targetType: "test.owner",
    /**
     * Serializes audit data in an integration-test double.
     *
     * @returns Serialized audit value.
     */
    serialize: () => ({ metadata: {} }),
    /**
     * Redacts audit data in an integration-test double.
     *
     * @returns Redacted audit value.
     */
    redact: () => ({ metadata: { redacted: true } }),
  },
] satisfies readonly AuditEventDefinition<never>[];

describe("account database erasure", () => {
  it("rolls back safely, erases every account link, and preserves shared data", async () => {
    const client = new PGlite();
    await stage("migration", async () => await migrate(client));
    await stage("fixture setup", async () => await seedInventory(client));
    const db = drizzle({
      client: client,
      relations: schema.relations,
    }) as unknown as Database;
    const targetClerkId = "user_to_erase";
    const logger = createLogger({
      app: "api",
      environment: "test",
      transports: [
        {
          /** Discards structured log events during this integration test. */
          log() {},
        },
      ],
    });
    const service = createErasureService(
      db,
      logger,
      undefined,
      createAuditService(logger, [
        ...accountErasureAuditEvents,
        ...fixtureAuditEvents,
      ]),
    );
    const subjectHmac = await createErasureSubjectHmac(
      targetClerkId,
      "test-erasure-hmac-secret-at-least-32-characters",
    );

    try {
      const request = await service.create({
        actor: { clerkId: targetClerkId, role: "user" },
        initiator: "self",
        subjectHmac,
        targetClerkId,
        verificationMethod: "clerk_reverification",
        verifiedAt: new Date(),
      });
      await expect(
        client.exec(`
          insert into feedback (submitter_clerk_id, title, description)
          values ('user_to_erase', 'Late write', 'must be blocked');
        `),
      ).rejects.toThrow("Account erasure is in progress.");
      await expect(
        client.exec(`
          insert into audit_event (
            action, target_type, target_id, actor_user_id, actor_username,
            actor_role, authorization_type, metadata, occurred_at
          ) values (
            'test.late_write', 'test.owner', '1000',
            (select id from users where clerk_id = 'user_to_erase'),
            'same_username', 'user', 'owner', '{}'::jsonb, now()
          );
        `),
      ).rejects.toThrow("Account erasure is in progress.");
      await expect(
        client.exec(`
          insert into audit_export (
            requested_by_user_id, requested_by_username, requested_by_role,
            reason, cutoff_at, high_water_event_id, high_water_recorded_at,
            event_count
          ) select
            u.id, u.username, 'admin', 'Late export', now() - interval '60 days',
            e.id, e.recorded_at, 1
          from users u cross join lateral (
            select id, recorded_at from audit_event order by id limit 1
          ) e where u.clerk_id = 'user_to_erase';
        `),
      ).rejects.toThrow("Account erasure is in progress.");
      await client.exec(`
        create rule erasure_test_block as on update to product
        where old.owner_clerk_id = 'user_to_erase'
        do instead nothing;
      `);
      await stage("rollback attempt", async () => {
        await expect(
          service.eraseDatabase(targetClerkId),
        ).rejects.toMatchObject({ code: "database_verification_failed" });
      });
      expect(
        await counts(
          client,
          `
          select
            (select count(*)::int from users where clerk_id = 'user_to_erase') as users,
            (select count(*)::int from resources where uploader_clerk_id = 'user_to_erase') as resources,
            (select count(*)::int from product where owner_clerk_id = 'user_to_erase') as products
        `,
        ),
      ).toEqual({ products: 1, resources: 1, users: 1 });
      expect(
        await row(
          client,
          `
          select actor_user_id is not null as "actorRetained",
            owner_user_id is not null as "ownerRetained"
          from audit_event where action = 'account.erasure.requested'
        `,
        ),
      ).toEqual({ actorRetained: true, ownerRetained: true });
      await client.exec("drop rule erasure_test_block on product");

      await stage("concurrent erasure", async () => {
        await Promise.all([
          service.eraseDatabase(targetClerkId),
          service.eraseDatabase(targetClerkId),
        ]);
      });
      await stage("idempotent retry", async () => {
        await expect(
          service.eraseDatabase(targetClerkId),
        ).resolves.toBeUndefined();
      });

      expect(
        await counts(
          client,
          `
          select
            (select count(*)::int from users where clerk_id = 'user_to_erase') as users,
            (select count(*)::int from user_settings) as settings,
            (select count(*)::int from user_notifications) as notifications,
            (select count(*)::int from user_collection where name = 'Erased collection') as collections,
            (select count(*)::int from collection_item where display_name = 'Erased item') as items,
            (select count(*)::int from collection_item_ownership_period) as "ownershipPeriods",
            (select count(*)::int from resources where name = 'Erased resource') as resources,
            (select count(*)::int from feedback where title = 'Erased feedback') as feedback,
            (select count(*)::int from upload_session) as uploads,
            (select count(*)::int from feedback_votes where voter_clerk_id = 'user_to_erase') as votes
        `,
        ),
      ).toEqual({
        collections: 0,
        feedback: 0,
        items: 0,
        notifications: 0,
        ownershipPeriods: 1,
        resources: 0,
        settings: 0,
        uploads: 0,
        users: 0,
        votes: 0,
      });

      expect(
        await row(
          client,
          `
          select owner_clerk_id as "ownerClerkId", privated_by_clerk_id as "privatedByClerkId"
          from product where name = 'Preserved product'
        `,
        ),
      ).toEqual({ ownerClerkId: null, privatedByClerkId: null });
      expect(
        await row(
          client,
          `
          select uploaded_by_clerk_id as "uploadedByClerkId",
            deleted_by_clerk_id as "deletedByClerkId", deleted_by_role as "deletedByRole",
            deleted_at is not null as "keptDeletionTime"
          from maker_image where file_name = 'preserved-maker.png'
        `,
        ),
      ).toEqual({
        deletedByClerkId: null,
        deletedByRole: "admin",
        keptDeletionTime: true,
        uploadedByClerkId: null,
      });
      expect(
        await row(
          client,
          `
          select uploaded_by_clerk_id as "uploadedByClerkId",
            deleted_by_clerk_id as "deletedByClerkId", deleted_by_role as "deletedByRole",
            deleted_at is not null as "keptDeletionTime"
          from product_image where file_name = 'preserved-product.png'
        `,
        ),
      ).toEqual({
        deletedByClerkId: null,
        deletedByRole: "owner",
        keptDeletionTime: true,
        uploadedByClerkId: null,
      });
      expect(
        await row(
          client,
          `
          select uploaded_by_clerk_id as "uploadedByClerkId",
            deleted_by_clerk_id as "deletedByClerkId", deleted_by_role as "deletedByRole"
          from material_image where file_name = 'preserved-material.png'
        `,
        ),
      ).toEqual({
        deletedByClerkId: null,
        deletedByRole: "admin",
        uploadedByClerkId: null,
      });
      expect(
        await row(
          client,
          `
          select purchased_from_user_id as "purchasedFromUserId",
            purchased_from_user as "purchasedFromUser",
            sold_to_user_id as "soldToUserId", sold_to_user as "soldToUser",
            privated_by_clerk_id as "privatedByClerkId"
          from collection_item where display_name = 'Preserved item'
        `,
        ),
      ).toEqual({
        privatedByClerkId: null,
        purchasedFromUser: null,
        purchasedFromUserId: null,
        soldToUser: null,
        soldToUserId: null,
      });
      expect(
        await row(
          client,
          `
          select uploader_clerk_id as "uploaderClerkId",
            privated_by_clerk_id as "privatedByClerkId",
            deleted_by_clerk_id as "deletedByClerkId"
          from resources where name = 'Preserved resource'
        `,
        ),
      ).toEqual({
        deletedByClerkId: null,
        privatedByClerkId: null,
        uploaderClerkId: "other_user",
      });
      expect(
        await counts(
          client,
          `
          select
            (select count(*)::int from product_material) as product_materials,
            (select count(*)::int from resource_downloads) as surviving_downloads,
            (select count(*)::int from resource_categories where created_by_clerk_id is null) as categories,
            (select count(*) > 0 from resource_notifications rn join resources r on r.id = rn.resource_id where r.name = 'Preserved resource' and rn.read_at is null and rn.read_by_clerk_id is null) as resource_notifications,
            (select count(*)::int from feedback_notifications where read_at is null and read_by_clerk_id is null) as feedback_notifications,
            (select count(*)::int from feature_flags where created_by_clerk_id is null and updated_by_clerk_id is null and archived_by_clerk_id is null) as flags,
            (select count(*)::int from feature_flag_user_overrides where created_by_clerk_id is null and updated_by_clerk_id is null) as overrides
        `,
        ),
      ).toEqual({
        categories: 1,
        feedback_notifications: 1,
        flags: 1,
        overrides: 1,
        product_materials: 1,
        resource_notifications: true,
        surviving_downloads: 1,
      });

      await client.exec(`
        insert into users (clerk_id, username)
        values ('new_clerk_account', 'same_username');
      `);
      expect(
        await counts(
          client,
          `
          select
            (select count(*)::int from user_settings us join users u on u.id = us.user_id where u.clerk_id = 'new_clerk_account') as settings,
            (select count(*)::int from user_collection uc join users u on u.id = uc.owner_id where u.clerk_id = 'new_clerk_account') as collections,
            (select count(*)::int from feature_flag_user_overrides ffu join users u on u.id = ffu.user_id where u.clerk_id = 'new_clerk_account') as overrides
        `,
        ),
      ).toEqual({ collections: 0, overrides: 0, settings: 0 });

      expect(
        await counts(
          client,
          `
          select
            count(*)::int as events,
            count(*) filter (where actor_user_id is not null)::int as "actorLinks",
            count(*) filter (where owner_user_id is not null)::int as "ownerLinks",
            count(*) filter (where actor_username = 'Deleted user')::int as "deletedActors",
            count(*) filter (where reason = '[erased]')::int as "redactedReasons",
            count(*) filter (where metadata = '{"redacted": true}'::jsonb)::int as "redactedPayloads"
          from audit_event
        `,
        ),
      ).toEqual({
        actorLinks: 1,
        deletedActors: 2,
        events: 3,
        ownerLinks: 0,
        redactedPayloads: 2,
        redactedReasons: 2,
      });
      expect(
        await row(
          client,
          `
          select actor_user_id as "actorUserId", actor_username as "actorUsername",
            owner_user_id as "ownerUserId", metadata, request_id as "requestId"
          from audit_event where action = 'account.erasure.requested'
        `,
        ),
      ).toEqual({
        actorUserId: null,
        actorUsername: "Deleted user",
        metadata: {
          attempts: 0,
          exceptionCount: 0,
          initiator: "self",
          status: "pending",
          verificationMethod: "clerk_reverification",
        },
        ownerUserId: null,
        requestId: request.id,
      });
      expect(
        await row(
          client,
          `
          select requested_by_user_id as "requestedByUserId",
            requested_by_username as "requestedByUsername", reason, sha256
          from audit_export
        `,
        ),
      ).toEqual({
        reason: "[erased]",
        requestedByUserId: null,
        requestedByUsername: "Deleted user",
        sha256: "a".repeat(64),
      });
    } finally {
      await client.close();
    }
  }, 30_000);
});

/**
 * Returns the first count row from a test query.
 *
 * @param client - In-memory Postgres client.
 * @param query - Count query to execute.
 * @returns First returned count row.
 * @rejects When the query fails.
 */
async function counts(client: PGlite, query: string) {
  return await row(client, query);
}

/**
 * Runs a database-erasure test stage with contextual failure reporting.
 *
 * @param name - Stage name included in failures.
 * @param operation - Asynchronous stage to run.
 * @returns Completion after the stage succeeds.
 * @rejects When the stage fails, with the original error preserved as its cause.
 */
async function stage(name: string, operation: () => Promise<void>) {
  try {
    await operation();
  } catch (error) {
    throw new Error(`Database erasure test failed during ${name}.`, {
      cause: error,
    });
  }
}

/**
 * Returns the first row from a test query.
 *
 * @param client - In-memory Postgres client.
 * @param query - Query to execute.
 * @returns First returned row, or `undefined` when empty.
 * @rejects When the query fails.
 */
async function row(client: PGlite, query: string) {
  const result = await client.query<Record<string, unknown>>(query);
  return result.rows[0];
}

/**
 * Applies database migrations to the integration-test database.
 *
 * @param client - In-memory Postgres client to migrate.
 * @rejects When migration files cannot be read or executed.
 */
async function migrate(client: PGlite) {
  const migrationsFolder = fileURLToPath(
    new URL("../../../../database/drizzle", import.meta.url),
  );
  await migratePglite(drizzle({ client: client }), {
    migrationsFolder: migrationsFolder,
  });
}

/**
 * Seeds account-owned and shared records for erasure verification.
 *
 * @param client - In-memory PostgreSQL client.
 * @returns Completion after fixture insertion.
 * @rejects When fixture insertion fails.
 */
async function seedInventory(client: PGlite) {
  await client.exec(`
    insert into users (clerk_id, username) values
      ('user_to_erase', 'same_username'),
      ('other_user', 'other_username');
    insert into audit_event (
      action, target_type, target_id, actor_user_id, owner_user_id,
      actor_username, actor_role, authorization_type, permission, reason,
      metadata, occurred_at
    ) values (
      'test.owner_updated', 'test.owner', '1000',
      (select id from users where clerk_id = 'user_to_erase'),
      (select id from users where clerk_id = 'user_to_erase'),
      'same_username', 'user', 'owner', null, 'same_username reason',
      '{"name":"same_username"}'::jsonb, now()
    ), (
      'test.admin_updated', 'test.owner', '1000',
      (select id from users where clerk_id = 'other_user'),
      (select id from users where clerk_id = 'user_to_erase'),
      'other_username', 'admin', 'permission', 'collections.manage',
      'same_username reason', '{"name":"same_username"}'::jsonb, now()
    );
    insert into audit_export (
      requested_by_user_id, requested_by_username, requested_by_role, reason,
      cutoff_at, high_water_event_id, high_water_recorded_at, event_count,
      sha256, completed_at
    ) select
      u.id, u.username, 'admin', 'same_username export reason', now(),
      e.id, e.recorded_at, 1, repeat('a', 64), now()
    from users u cross join lateral (
      select id, recorded_at from audit_event order by id limit 1
    ) e where u.clerk_id = 'user_to_erase';
    insert into user_settings (user_id)
      select id from users where clerk_id = 'user_to_erase';
    insert into user_notifications (user_id, send_id, title, message)
      select id, 'erasure-send', 'Erased title', 'Erased message' from users where clerk_id = 'user_to_erase';

    insert into makers (name, slug, root_url) values ('Shared maker', 'shared-maker', 'https://maker.test');
    insert into maker_image (
      maker_id, position, file_name, content_type, size, sha256,
      object_path, url, uploaded_by_clerk_id, deleted_at,
      deleted_by_clerk_id, deleted_by_role
    ) values (
      (select id from makers where name = 'Shared maker'), 0,
      'preserved-maker.png', 'image/png', 10, repeat('b', 64),
      'images/makers/preserved.png', 'https://cdn.test/makers/preserved.png',
      'user_to_erase', now(), 'user_to_erase', 'admin'
    );
    insert into product_types (name, slug) values ('Spinner', 'spinner');
    insert into materials (name, slug) values ('Metal', 'metal');
    insert into product (
      product_type_id, maker_id, owner_clerk_id, name, slug, is_private,
      private_reason, privated_at, privated_by_clerk_id
    ) values (
      (select id from product_types where slug = 'spinner'),
      (select id from makers where name = 'Shared maker'),
      'user_to_erase', 'Preserved product', 'preserved-product', true,
      'moderated', now(), 'user_to_erase'
    );
    insert into product_material (product_id) values (
      (select id from product where slug = 'preserved-product')
    );
    insert into product_material_component (product_material_id, material_id) values (
      (select id from product_material where product_id =
        (select id from product where slug = 'preserved-product')),
      (select id from materials where slug = 'metal')
    );
    insert into product_image (
      product_id, position, file_name, content_type, size, sha256,
      object_path, url, uploaded_by_clerk_id, deleted_at,
      deleted_by_clerk_id, deleted_by_role
    ) values (
      (select id from product where slug = 'preserved-product'), 0,
      'preserved-product.png', 'image/png', 10, repeat('a', 64),
      'images/products/preserved.png', 'https://cdn.test/products/preserved.png',
      'user_to_erase', now(), 'user_to_erase', 'owner'
    );
    insert into material_image (
      material_id, position, file_name, content_type, size, sha256,
      object_path, url, uploaded_by_clerk_id, deleted_at,
      deleted_by_clerk_id, deleted_by_role
    ) values (
      (select id from materials where slug = 'metal'), 0,
      'preserved-material.png', 'image/png', 10, repeat('f', 64),
      'images/materials/metal.png', 'https://cdn.test/materials/metal.png',
      'user_to_erase', now(), 'user_to_erase', 'admin'
    );

    insert into user_collection (owner_id, name, normalized_name, is_private)
      select id, 'Erased collection', 'erased collection', false
      from users where clerk_id = 'user_to_erase';
    insert into user_collection (
      owner_id, name, normalized_name, is_private, private_reason,
      privated_at, privated_by_clerk_id
    ) select id, 'Preserved collection', 'preserved collection', true,
      'moderated', now(), 'user_to_erase'
      from users where clerk_id = 'other_user';
    insert into collection_item (owner_id, collection_id, display_name)
      select owner_id, id, 'Erased item' from user_collection
      where name = 'Erased collection';
    insert into collection_item (
      owner_id, collection_id, display_name, purchased_from_user_id,
      purchased_from_user, sold_to_user_id, sold_to_user, is_private,
      private_reason, privated_at, privated_by_clerk_id
    ) select uc.owner_id, uc.id, 'Preserved item', target.id,
      'same_username', target.id, 'same_username', true,
      'moderated', now(), 'user_to_erase'
      from user_collection uc cross join users target
      where uc.name = 'Preserved collection'
        and target.clerk_id = 'user_to_erase';
    insert into collection_item_ownership_period (
      collection_item_id, effective_start_date, start_date_imputed, entry_reason
    ) select id, current_date, true, 'unknown'
      from collection_item where display_name in ('Erased item', 'Preserved item');
    insert into collection_image (
      collection_id, is_current, position, file_name, content_type, size,
      sha256, object_path, url, uploaded_by_clerk_id
    ) values
      ((select id from user_collection where name = 'Erased collection'), true,
       0, 'erased-collection.png', 'image/png', 10, repeat('b', 64),
       'images/collections/erased.png', 'https://cdn.test/collections/erased.png', 'user_to_erase'),
      ((select id from user_collection where name = 'Preserved collection'), true,
       0, 'preserved-collection.png', 'image/png', 10, repeat('c', 64),
       'images/collections/preserved.png', 'https://cdn.test/collections/preserved.png', 'user_to_erase');
    insert into collection_item_image (
      collection_item_id, position, file_name, content_type, size, sha256,
      object_path, url, uploaded_by_clerk_id
    ) values (
      (select id from collection_item where display_name = 'Erased item'), 0,
      'erased-item.png', 'image/png', 10, repeat('d', 64),
      'images/collection-items/erased.png', 'https://cdn.test/items/erased.png', 'user_to_erase'
    );
    insert into collection_item_image (
      collection_item_id, position, file_name, content_type, size, sha256,
      object_path, url, uploaded_by_clerk_id, deleted_at,
      deleted_by_clerk_id, deleted_by_role
    ) values (
      (select id from collection_item where display_name = 'Preserved item'), 0,
      'preserved-item.png', 'image/png', 10, repeat('e', 64),
      'images/collection-items/preserved.png', 'https://cdn.test/items/preserved.png',
      'user_to_erase', now(), 'user_to_erase', 'owner'
    );

    insert into resource_categories (name, slug, created_by_clerk_id)
    values ('Shared category', 'shared-category', 'user_to_erase');
    insert into resources (uploader_clerk_id, name, description)
    values ('user_to_erase', 'Erased resource', 'delete me');
    insert into resources (
      uploader_clerk_id, name, description, is_private, private_reason,
      privated_at, privated_by_clerk_id, deleted_at, deleted_by_clerk_id,
      deleted_by_role
    ) values (
      'other_user', 'Preserved resource', 'keep me', true, 'moderated',
      now(), 'user_to_erase', now(), 'user_to_erase', 'admin'
    );
    insert into resource_images (
      resource_id, position, file_name, content_type, size, object_path, url
    ) values (
      (select id from resources where name = 'Erased resource'), 0,
      'resource.png', 'image/png', 10, 'images/resources/erased.png',
      'https://cdn.test/resources/erased.png'
    );
    insert into resource_versions (resource_id, version) values
      ((select id from resources where name = 'Erased resource'), 1),
      ((select id from resources where name = 'Preserved resource'), 1);
    insert into resource_files (
      version_id, file_name, content_type, size, object_path, url
    ) values
      ((select id from resource_versions where resource_id = (select id from resources where name = 'Erased resource')),
       'erased.pdf', 'application/pdf', 10, 'resources/files/erased.pdf', 'https://cdn.test/files/erased.pdf'),
      ((select id from resource_versions where resource_id = (select id from resources where name = 'Preserved resource')),
       'preserved.pdf', 'application/pdf', 10, 'resources/files/preserved.pdf', 'https://cdn.test/files/preserved.pdf');
    insert into resource_downloads (version_id, user_clerk_id)
      select rv.id, downloader.clerk_id from resource_versions rv
      join resources r on r.id = rv.resource_id
      cross join (values ('user_to_erase'), ('other_user')) downloader(clerk_id)
      where r.name = 'Preserved resource';
    insert into resources_to_categories (resource_id, category_id) values (
      (select id from resources where name = 'Preserved resource'),
      (select id from resource_categories where slug = 'shared-category')
    );
    insert into resource_notifications (
      type, resource_id, uploader_clerk_id
    ) values (
      'resource_created', (select id from resources where name = 'Erased resource'),
      'user_to_erase'
    );
    insert into resource_notifications (
      type, resource_id, uploader_clerk_id, read_at, read_by_clerk_id
    ) values (
      'resource_created', (select id from resources where name = 'Preserved resource'),
      'other_user', now(), 'user_to_erase'
    );

    insert into feedback (submitter_clerk_id, title, description)
    values
      ('user_to_erase', 'Erased feedback', 'delete me'),
      ('other_user', 'Preserved feedback', 'keep me');
    insert into feedback_votes (feedback_id, voter_clerk_id) values
      ((select id from feedback where title = 'Erased feedback'), 'other_user'),
      ((select id from feedback where title = 'Preserved feedback'), 'user_to_erase');
    insert into feedback_notifications (
      feedback_id, type, read_at, read_by_clerk_id
    ) values (
      (select id from feedback where title = 'Preserved feedback'),
      'submitted', now(), 'user_to_erase'
    );

    insert into feature_flags (
      id, slug, name, audience, archived_at, archived_by_clerk_id,
      created_by_clerk_id, updated_by_clerk_id
    ) values (
      '00000000-0000-4000-8000-000000000001', 'shared-flag', 'Shared flag',
      'user', now(), 'user_to_erase', 'user_to_erase', 'user_to_erase'
    );
    insert into feature_flag_user_overrides (
      id, flag_id, user_id, source, enabled,
      created_by_clerk_id, updated_by_clerk_id
    ) values
      ('00000000-0000-4000-8000-000000000002',
       '00000000-0000-4000-8000-000000000001',
       (select id from users where clerk_id = 'user_to_erase'),
       'user', true, 'user_to_erase', 'user_to_erase'),
      ('00000000-0000-4000-8000-000000000003',
       '00000000-0000-4000-8000-000000000001',
       (select id from users where clerk_id = 'other_user'),
       'admin', true, 'user_to_erase', 'user_to_erase');

    insert into upload_session (
      id, uploader_clerk_id, target_type, target_id, expires_at, payload
    ) values (
      '00000000-0000-4000-8000-000000000004', 'user_to_erase',
      'resource', (select id from resources where name = 'Erased resource'),
      now() + interval '1 hour', '{"personal":"payload"}'::jsonb
    );
    insert into upload_file (
      id, session_id, kind, position, file_name, content_type, size, sha256,
      object_path, url
    ) values (
      '00000000-0000-4000-8000-000000000005',
      '00000000-0000-4000-8000-000000000004', 'file', 0,
      'staged.txt', 'text/plain', 10, repeat('f', 64),
      'staged/private.txt', 'https://cdn.test/staged/private.txt'
    );
  `);
}
