import { fileURLToPath } from "node:url";
import { createDb } from "../src/client.js";
import {
  type AppliedMigration,
  compareMigrationHistories,
  loadRepositoryMigrations,
} from "./migration-history.js";

/** Repository migration directory resolved independently of the caller. */
const migrationsFolder = fileURLToPath(new URL("../drizzle", import.meta.url));

/**
 * Reads and validates the selected local migration history.
 *
 * The transaction is read-only and this command never applies migrations or
 * repairs history.
 *
 * @rejects When configuration, database access, or history validation fails.
 */
async function main(): Promise<void> {
  const databaseUrl = getLocalDatabaseUrl();

  const migrations = loadRepositoryMigrations(migrationsFolder);
  const applied = await readAppliedMigrations(databaseUrl);
  const comparison = compareMigrationHistories(migrations, applied);

  console.log(`Local migration state: ${comparison.state}.`);
  console.log(comparison.summary);
  if (comparison.state !== "exact") {
    throw new Error(comparison.guidance);
  }
}

/**
 * Requires proof that the Infisical runner selected the local database.
 *
 * @returns Selected local connection URL.
 * @throws When the URL is not local or does not match the selector.
 */
function getLocalDatabaseUrl(): string {
  const initials = process.env.URL_INITIALS?.trim().toLowerCase();
  const expected = initials ? `pocket_trash_${initials}` : "pocket_trash";
  const databaseUrl = process.env.DATABASE_URL ?? "";
  const url = URL.canParse(databaseUrl) ? new URL(databaseUrl) : undefined;
  if (url?.hostname !== "127.0.0.1" || url.pathname !== `/${expected}`) {
    throw new Error(
      `The local database ${expected} was not selected as DATABASE_URL. Run this check with pnpm db:validate:personal.`,
    );
  }

  return databaseUrl;
}

/**
 * Reads Drizzle history inside a database-enforced read-only transaction.
 *
 * @param databaseUrl - Selected local connection URL.
 * @returns Applied rows, or `null` when the history table is absent.
 * @rejects When the query fails for any reason other than a missing table.
 */
async function readAppliedMigrations(
  databaseUrl: string,
): Promise<AppliedMigration[] | null> {
  const { $client: pool } = createDb({ databaseUrl });
  try {
    const client = await pool.connect();
    try {
      await client.query("begin read only");
      const { rows } = await client.query<AppliedMigration>(`
        select hash, created_at::float8 as "createdAt", name as tag
        from drizzle.__drizzle_migrations
        order by id
      `);
      return rows;
    } finally {
      // Closing the connection ends the read-only transaction.
      client.release(true);
    }
  } catch (error) {
    const code = error instanceof Error && "code" in error && error.code;
    if (code === "42P01") return null;
    if (code === "42703") {
      throw new Error(
        "The selected local database has a legacy migration ledger. Drop it with pnpm db:drop, then run pnpm db:migrate; do not convert or edit ledger rows.",
      );
    }
    throw error;
  } finally {
    await pool.end();
  }
}

await main();
