/** Clerk API key operations used to revoke a user's keys. */
export type ApiKeyRevoker = {
  /**
   * Lists one page of a subject's valid API keys.
   *
   * @param params - Subject and page size.
   * @returns Valid API keys in the page.
   * @rejects When Clerk cannot list the keys.
   */
  list(params: {
    /** Maximum keys requested. */
    limit: number;
    /** Clerk user identifier that owns the keys. */
    subject: string;
  }): Promise<{
    /** Valid API keys in the page. */
    data: Array<{
      /** Clerk API key identifier. */
      id: string;
    }>;
  }>;
  /**
   * Revokes one API key.
   *
   * @param params - Key and revocation reason.
   * @returns Clerk's revoked key.
   * @rejects When Clerk cannot revoke the key.
   */
  revoke(params: {
    /** Clerk API key identifier. */
    apiKeyId: string;
    /** Reason recorded on the revoked key. */
    revocationReason: string;
  }): Promise<unknown>;
};

/**
 * Revokes every valid API key a Clerk user owns, including keys created while revoking.
 *
 * @param apiKeys - Clerk API key client.
 * @param subject - Clerk user identifier.
 * @param reason - Reason recorded on each revoked key.
 * @returns Number of keys revoked.
 * @rejects When Clerk cannot list or revoke a key, or still lists a key it revoked.
 */
export async function revokeUserApiKeys(
  apiKeys: ApiKeyRevoker,
  subject: string,
  reason: string,
): Promise<number> {
  const revoked = new Set<string>();
  // Revoked keys leave the valid list, so re-read the first page until it is empty.
  for (;;) {
    const { data } = await apiKeys.list({ limit: 100, subject });
    if (data.length === 0) return revoked.size;
    for (const { id } of data) {
      // Clerk still lists a key we revoked: fail so the caller retries instead of looping.
      if (revoked.has(id))
        throw new Error("Clerk still lists a revoked API key.");
      await apiKeys.revoke({ apiKeyId: id, revocationReason: reason });
      revoked.add(id);
    }
  }
}
