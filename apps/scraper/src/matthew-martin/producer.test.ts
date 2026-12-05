import { createNoopLogger } from "@package/logger";
import { describe, expect, it, vi } from "vitest";
import type { ScraperQueues } from "../queue/queues.js";
import { matthewHistoricalSeeds, matthewKnownMissingUrl } from "./inventory.js";
import { discoverMatthewLinks, runMatthewProducer } from "./producer.js";
import type { MatthewReadResult } from "./source.js";
import type {
  MatthewCandidate,
  MatthewCheckpoint,
  MatthewCheckpointStore,
  MatthewCrawlMode,
} from "./state.js";

/** Creates a candidate with independent discovered and verified source identity.
 * @param url - Public product URL.
 * @returns A live discovery candidate.
 */
function candidate(
  url = "https://www.matthewmartinmakes.com/shop/p/og1-354",
): MatthewCandidate {
  return {
    url,
    originalUrl: url,
    kind: "product",
    provenance: "origin",
    discovery: "published-link",
    observedNumber: null,
  };
}

/** Creates mutable in-memory checkpoint and portable queue boundaries.
 * @param checkpoint - Saved backfill/current state.
 * @returns Producer dependencies and captured mutations.
 */
function fixture(checkpoint: MatthewCheckpoint) {
  const states = new Map<MatthewCrawlMode, MatthewCheckpoint>([
    ["backfill", checkpoint],
    ["current", checkpoint],
  ]);
  const save = vi.fn(
    async (mode: MatthewCrawlMode, state: MatthewCheckpoint) => {
      states.set(mode, structuredClone(state));
    },
  );
  const withLease = vi.fn(
    async (_mode: MatthewCrawlMode, execute: () => Promise<unknown>) =>
      await execute(),
  );
  const store: MatthewCheckpointStore = {
    /** Reads an isolated saved fixture state.
     * @param mode - Independent crawl mode.
     * @returns A cloned checkpoint, or undefined.
     */
    load: async (mode) =>
      states.has(mode) ? structuredClone(states.get(mode)) : undefined,
    save,
    withLease: withLease as MatthewCheckpointStore["withLease"],
  };
  const enqueueMany = vi.fn(async (jobs: unknown[]) =>
    jobs.map(() => ({ accepted: true, replacedCompleted: false })),
  );
  const queues = { items: { enqueueMany } } as unknown as Pick<
    ScraperQueues,
    "items"
  >;
  return {
    store,
    save,
    withLease,
    states,
    queues,
    enqueueMany,
    logger: createNoopLogger({ app: "scraper" }),
  };
}

/** Produces a minimal valid source page.
 * @returns Public product HTML.
 */
function fountainPage(): string {
  return `<script type="application/ld+json">{"@type":"Product","name":"OG1 #354 — Fountain","description":"Titanium body. International cartridge/converter."}</script>`;
}

/** Creates a bounded numeric resume point.
 * @param nextNumber - First unfinished candidate.
 * @param highestObserved - Confirmed enumeration bound.
 * @returns A valid checkpoint.
 */
function checkpoint(nextNumber = 1, highestObserved = 1): MatthewCheckpoint {
  return {
    version: 1,
    nextNumber,
    pausedUntil: 0,
    highestObserved,
    pending: [],
    visited: [],
    outcomes: {},
  };
}

describe("Matthew resumable discovery", () => {
  it("consumes all 47 saved historical URLs before numeric probing", async () => {
    expect(matthewHistoricalSeeds).toHaveLength(47);
    const f = fixture(checkpoint());
    const store: MatthewCheckpointStore = {
      ...f.store,
      /** Simulates the first crawl.
       * @returns No saved checkpoint.
       */
      load: async () => undefined,
    };
    const read = vi.fn(
      async (url: string): Promise<MatthewReadResult> => ({
        status: "ok",
        url,
        httpStatus: 200,
        body: "<urlset/>",
      }),
    );
    await runMatthewProducer({
      ...f,
      store,
      client: { read },
      mode: "backfill",
      dryRun: false,
      limit: 1,
    });
    const state = f.states.get("backfill");
    expect(
      matthewHistoricalSeeds.every((seed) =>
        state?.pending.some(({ url }) => url === seed.url),
      ),
    ).toBe(true);
    expect(state?.outcomes[matthewKnownMissingUrl]?.status).toBe("not-found");
    expect(state?.outcomes[matthewKnownMissingUrl]?.checkedAt).toBe(0);
    expect(state?.nextNumber).toBe(1);
  });

  it("advances hard/soft 404s, skips the completed #250 candidate, and resumes the next number", async () => {
    const state = checkpoint(249, 252);
    state.visited.push(matthewKnownMissingUrl);
    const f = fixture(state);
    const read = vi.fn(
      async (url: string): Promise<MatthewReadResult> => ({
        status: url.endsWith("249") ? "not-found" : "soft-404",
        url,
        httpStatus: url.endsWith("249") ? 404 : 200,
      }),
    );
    const result = await runMatthewProducer({
      ...f,
      client: { read },
      mode: "backfill",
      dryRun: false,
      limit: 2,
    });
    expect(read.mock.calls.map(([url]) => url)).toEqual([
      "https://www.matthewmartinmakes.com/shop/p/og1-249",
      "https://www.matthewmartinmakes.com/shop/p/og1-251",
    ]);
    expect(result.nextNumber).toBe(252);
    expect(result.notFoundCount).toBe(2);
    expect(f.states.get("backfill")?.nextNumber).toBe(252);
    expect(f.enqueueMany).not.toHaveBeenCalled();
  });

  it("persists Retry-After and bounds transient attempts across resumes", async () => {
    const f = fixture(checkpoint());
    let now = 1000;
    const read = vi.fn(
      async (url: string): Promise<MatthewReadResult> => ({
        status: "transient",
        url,
        httpStatus: 429,
        retryAfterMs: 1000,
      }),
    );
    /** Resumes the same persisted retry state.
     * @returns The next crawl result.
     * @rejects When the producer cannot persist or deliver its work.
     */
    const run = () =>
      runMatthewProducer({
        ...f,
        client: { read },
        mode: "backfill",
        dryRun: false,
        /** Supplies the deterministic retry clock.
         * @returns UTC epoch milliseconds.
         */
        now: () => now,
      });
    expect((await run()).nextNumber).toBe(1);
    expect((await run()).fetchedCount).toBe(0);
    now = 2500;
    await run();
    now = 4000;
    expect((await run()).nextNumber).toBe(2);
    expect((await run()).fetchedCount).toBe(0);
    expect(read).toHaveBeenCalledTimes(3);
    expect(
      f.states.get("backfill")?.outcomes[
        "https://www.matthewmartinmakes.com/shop/p/og1-1"
      ]?.status,
    ).toBe("transient-exhausted");
  });

  it("preserves the last verified observation when a formerly live listing disappears", async () => {
    const state = checkpoint();
    const source = candidate();
    state.pending.push(source);
    const f = fixture(state);
    await runMatthewProducer({
      ...f,
      client: {
        /** Returns a controlled public response.
         * @param url - Candidate URL under test.
         * @returns The fixture's verified or missing source outcome.
         */
        read: async (url) => ({
          status: "ok",
          url,
          httpStatus: 200,
          body: fountainPage(),
        }),
      },
      mode: "current",
      dryRun: false,
      limit: 1,
      /** Supplies the first verification time.
       * @returns UTC epoch milliseconds.
       */
      now: () => 1000,
    });
    const saved = f.states.get("current")!;
    const verified = saved.outcomes[source.url]!;
    saved.pending = [source];
    saved.visited = [];
    await runMatthewProducer({
      ...f,
      client: {
        /** Returns a controlled public response.
         * @param url - Candidate URL under test.
         * @returns The fixture's verified or missing source outcome.
         */
        read: async (url) => ({ status: "not-found", url, httpStatus: 404 }),
      },
      mode: "current",
      dryRun: false,
      limit: 1,
      /** Supplies the later missing-page check time.
       * @returns UTC epoch milliseconds.
       */
      now: () => 2000,
    });
    expect(f.states.get("current")?.outcomes[source.url]).toMatchObject({
      status: "not-found",
      checkedAt: 2000,
      verifiedAt: 1000,
      observation: verified.observation,
      sourceId: verified.sourceId,
    });
    expect(f.enqueueMany).toHaveBeenCalledTimes(1);
  });

  it("leaves catalog queues and saved cursors untouched in dry run", async () => {
    const state = checkpoint();
    state.pending.push(candidate());
    const f = fixture(state);
    const read = vi.fn(
      async (url: string): Promise<MatthewReadResult> => ({
        status: "ok",
        url,
        httpStatus: 200,
        body: fountainPage(),
      }),
    );
    const result = await runMatthewProducer({
      ...f,
      client: { read },
      mode: "current",
      dryRun: true,
      limit: 1,
    });
    expect(result.fetchedCount).toBe(1);
    expect(f.enqueueMany).not.toHaveBeenCalled();
    expect(f.save).not.toHaveBeenCalled();
    expect(f.withLease).not.toHaveBeenCalled();
    expect(f.states.get("current")).toEqual(state);
  });

  it("enqueues content identity before advancing a cursor and keeps a failed delivery resumable", async () => {
    const state = checkpoint();
    state.pending.push(
      candidate(
        "https://www.matthewmartinmakes.com/shop/p/og1-304-z3ffm-ezys9",
      ),
    );
    const f = fixture(state);
    const read = vi.fn(
      async (url: string): Promise<MatthewReadResult> => ({
        status: "ok",
        url,
        httpStatus: 200,
        body: fountainPage(),
      }),
    );
    f.enqueueMany.mockRejectedValueOnce(new Error("Queue unavailable"));
    await expect(
      runMatthewProducer({
        ...f,
        client: { read },
        mode: "current",
        dryRun: false,
        limit: 1,
      }),
    ).rejects.toThrow("Queue unavailable");
    expect(f.save).not.toHaveBeenCalled();
    await runMatthewProducer({
      ...f,
      client: { read },
      mode: "current",
      dryRun: false,
      limit: 1,
    });
    const jobs = f.enqueueMany.mock.calls.at(-1)?.[0] as {
      /** Portable queued source observation. */
      payload: {
        /** Content-derived source identity and serial. */
        item: {
          /** Observed pen number, never the URL's digits. */
          serialNumber: number;
          /** Stable identity used to resume queue delivery. */
          sourceId: string;
        };
      };
    }[];
    expect(jobs[0]?.payload.item.serialNumber).toBe(354);
    expect(jobs[0]?.payload.item.sourceId).toBe("og1:354");
    expect(f.states.get("current")?.visited).toContain(state.pending[0]!.url);
  });
});

it("discovers published archive and sitemap links while rejecting JSON and unrelated origins", () => {
  const parent = {
    ...candidate(
      "https://web.archive.org/web/20190919092454id_/http://www.mcmpens.com/theshop",
    ),
    originalUrl: "http://www.mcmpens.com/theshop",
    kind: "index" as const,
    provenance: "archive" as const,
  };
  const links = discoverMatthewLinks(
    `<a href="/theshop/og1-template">Pen</a><a href="/web/20190919092331/http://www.mcmpens.com/theshop/og1-other">Other</a><a href="https://example.com/shop/p/evil">Other site</a><a href="/theshop/og1-template?format=json">JSON</a>`,
    parent,
  );
  expect(links).toHaveLength(2);
  expect(links.every(({ provenance }) => provenance === "archive")).toBe(true);
  expect(links[0]?.originalUrl).toBe(
    "http://www.mcmpens.com/theshop/og1-template",
  );
  expect(
    discoverMatthewLinks(
      "<urlset><loc>https://www.matthewmartinmakes.com/shop/p/og1-354</loc></urlset>",
      { ...candidate(), kind: "index" },
    )[0]?.discovery,
  ).toBe("published-sitemap");
});
