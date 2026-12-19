import { pathToFileURL } from "node:url";
import { createClerkClient } from "@clerk/backend";
import {
  type ApiKeyRevoker,
  revokeUserApiKeys,
} from "@package/services/api-keys";

/** Paginated Clerk user client used to find banned users. */
type ClerkUsersClient = {
  /**
   * Lists one page of Clerk users.
   *
   * @param input - Page size and zero-based offset.
   * @returns Clerk users and total user count.
   * @rejects When Clerk cannot list users.
   */
  getUserList(input: {
    /** Maximum users requested for the page. */
    limit: number;
    /** Number of users skipped before the page. */
    offset: number;
  }): Promise<{
    /** Clerk users in the requested page. */
    data: Array<{
      /** Whether Clerk blocks the user from signing in. */
      banned: boolean;
      /** Clerk user identifier. */
      id: string;
    }>;
    /** Total Clerk users across all pages. */
    totalCount: number;
  }>;
};

/** Outcome counts for one pass over banned users. */
export type RevokeBannedCounts = {
  /** Banned users examined. */
  banned: number;
  /** Banned users whose keys could not all be revoked. */
  failed: number;
  /** API keys revoked. */
  revoked: number;
};

/**
 * Revokes the API keys of every user Clerk shows as banned.
 *
 * Individual user failures are counted without stopping the remaining pass.
 * Run it while no staff unban or erase accounts: an unban mid-run can lose a replacement key, and a
 * deletion shifts later pages. Rerunning is safe because revoked keys leave the valid list.
 *
 * @param users - Paginated Clerk user client.
 * @param apiKeys - Clerk API key client.
 * @returns Aggregate revoke outcomes.
 * @rejects When Clerk page retrieval fails.
 */
export async function revokeBannedUserApiKeys(
  users: ClerkUsersClient,
  apiKeys: ApiKeyRevoker,
): Promise<RevokeBannedCounts> {
  const counts: RevokeBannedCounts = { banned: 0, failed: 0, revoked: 0 };
  for (let offset = 0; ; ) {
    const page = await users.getUserList({ limit: 100, offset });
    for (const user of page.data.filter((candidate) => candidate.banned)) {
      counts.banned += 1;
      try {
        counts.revoked += await revokeUserApiKeys(
          apiKeys,
          user.id,
          "user_banned",
        );
      } catch {
        counts.failed += 1;
      }
    }
    offset += page.data.length;
    if (page.data.length === 0 || offset >= page.totalCount) break;
  }
  return counts;
}

/**
 * Runs the one-time revoke CLI and prints its outcome counts.
 *
 * Individual user failures set a nonzero process exit code.
 *
 * @rejects When the Clerk secret key is missing, Clerk page retrieval fails, or output fails.
 */
async function main() {
  const secretKey = process.env.CLERK_SECRET_KEY;
  if (!secretKey) throw new Error("CLERK_SECRET_KEY is required.");
  const clerk = createClerkClient({ secretKey });
  const counts = await revokeBannedUserApiKeys(clerk.users, clerk.apiKeys);
  process.stdout.write(`${JSON.stringify(counts)}\n`);
  if (counts.failed > 0) process.exitCode = 1;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await main();
}
