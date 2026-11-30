import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { createRedisConnection } from "../queue/redis.js";
import { matthewItemSchema } from "./source-observation.js";

/** Candidate discovery evidence is distinct from HTTP/content verification. */
export const matthewCandidateSchema = z.object({
  url: z.url(),
  originalUrl: z.url(),
  kind: z.enum(["index", "product"]),
  provenance: z.enum(["origin", "archive"]),
  discovery: z.string(),
  observedNumber: z.number().int().positive().nullable(),
});
/** Portable public source candidate persisted in the backfill cursor. */
export type MatthewCandidate = z.infer<typeof matthewCandidateSchema>;
/** Current discovery and historical enumeration have independent cursors. */
export type MatthewCrawlMode = "current" | "backfill";
/** Validated per-candidate outcome; absence never means a pen did not historically exist. */
const outcomeSchema = z.object({
  candidate: matthewCandidateSchema,
  status: z.enum([
    "discovered",
    "live",
    "archived",
    "not-found",
    "soft-404",
    "excluded",
    "robots-blocked",
    "transient",
    "transient-exhausted",
    "unavailable",
  ]),
  attempts: z.number().int().nonnegative(),
  checkedAt: z.number().nonnegative(),
  retryAt: z.number().nullable(),
  httpStatus: z.number().int(),
  sourceId: z.string().nullable(),
  serialNumber: z.number().int().nullable(),
  detailsHash: z.string().nullable(),
  resolvedUrl: z.url().nullable(),
  observation: matthewItemSchema.nullable(),
  verifiedAt: z.number().nonnegative().nullable().default(null),
});
/** Saved candidate outcome, including original discovery provenance. */
export type MatthewOutcome = z.infer<typeof outcomeSchema>;
/** Versioned resumable cursor and verification outcomes. */
export const matthewCheckpointSchema = z.object({
  version: z.literal(1),
  nextNumber: z.number().int().positive(),
  pausedUntil: z.number().nonnegative().default(0),
  highestObserved: z.number().int().nonnegative(),
  visited: z.array(z.string()),
  pending: z.array(matthewCandidateSchema),
  outcomes: z.record(z.string(), outcomeSchema),
});
/** Portable checkpoint validated before a crawl resumes. */
export type MatthewCheckpoint = z.infer<typeof matthewCheckpointSchema>;

/** Redis-backed discovery metadata; it never writes catalog or object storage. */
export class MatthewDiscoveryStore {
  /** Existing deployment-scoped Redis connection. */
  private readonly redis: Pick<
    ReturnType<typeof createRedisConnection>,
    "get" | "set" | "eval"
  >;
  /** Active per-mode lease tokens held by this invocation. */
  private readonly leases = new Map<MatthewCrawlMode, string>();

  /** Wraps the existing checkpoint connection.
   * @param redis - Redis connection owned by the scraper job context.
   */
  constructor(
    redis: Pick<
      ReturnType<typeof createRedisConnection>,
      "get" | "set" | "eval"
    >,
  ) {
    this.redis = redis;
  }

  /** Reads and validates a cursor without changing discovery state.
   * @param mode - Independent crawl mode.
   * @returns Existing cursor, or undefined before its first run.
   * @rejects When saved state is malformed or Redis is unavailable.
   */
  async load(mode: MatthewCrawlMode): Promise<MatthewCheckpoint | undefined> {
    const raw = await this.redis.get(
      `scraper:matthew-martin:${mode}:checkpoint:v1`,
    );
    return raw === null
      ? undefined
      : matthewCheckpointSchema.parse(JSON.parse(raw));
  }

  /** Saves one completed candidate and extends the crawl lease atomically.
   * @param mode - Independent crawl mode.
   * @param checkpoint - Validated cursor and outcomes.
   * @rejects When the lease was lost or persistence fails.
   */
  async save(
    mode: MatthewCrawlMode,
    checkpoint: MatthewCheckpoint,
  ): Promise<void> {
    const token = this.leases.get(mode);
    if (!token)
      throw new Error("Matthew checkpoint requires an active crawl lease.");
    const saved = await this.redis.eval(
      "if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end; redis.call('SET', KEYS[2], ARGV[2]); redis.call('PEXPIRE', KEYS[1], 1800000); return 1",
      2,
      `scraper:matthew-martin:${mode}:lease:v1`,
      `scraper:matthew-martin:${mode}:checkpoint:v1`,
      token,
      JSON.stringify(matthewCheckpointSchema.parse(checkpoint)),
    );
    if (saved !== 1)
      throw new Error("Matthew crawl lease was lost before checkpoint save.");
  }

  /** Serializes one crawl mode while allowing current and historical work to share the request budget.
   * @param mode - Independent crawl mode.
   * @param operation - Cancellable crawl operation owned by the caller.
   * @returns The operation's result after releasing its mode lease.
   * @template Result - Result returned by the crawl operation.
   * @rejects When another worker owns the mode or the operation fails.
   */
  async withLease<Result>(
    mode: MatthewCrawlMode,
    operation: () => Promise<Result>,
  ): Promise<Result> {
    const key = `scraper:matthew-martin:${mode}:lease:v1`;
    const token = randomUUID();
    if ((await this.redis.set(key, token, "PX", 1_800_000, "NX")) !== "OK")
      throw new Error(`Matthew ${mode} crawl is already running.`);
    this.leases.set(mode, token);
    try {
      return await operation();
    } finally {
      this.leases.delete(mode);
      await this.redis.eval(
        "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end; return 0",
        1,
        key,
        token,
      );
    }
  }
}

/** Minimal checkpoint boundary accepted by producers and deterministic fixtures. */
export type MatthewCheckpointStore = Pick<
  MatthewDiscoveryStore,
  "load" | "save" | "withLease"
>;
