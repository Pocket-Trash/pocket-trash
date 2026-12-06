import { createNoopLogger } from "@package/logger";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runAutmogProducer } from "./autmog/producer.js";
import { finishScraperRun, startScraperRun } from "./db/autmog.js";
import { runGrimsmoProducer } from "./grimsmo/producer.js";
import {
  runAllSourceProducerJobs,
  runMatthewProducerJob,
  runQueueProcessorJob,
  runSourceProducerJob,
  ScraperCommandInterruptedError,
  type ScraperJobContext,
  scraperSourceKeys,
} from "./jobs.js";
import { runMatthewProducer } from "./matthew-martin/producer.js";
import { runQueueProcessor } from "./queue/processor.js";
import { scraperSources } from "./scraper-types.js";

vi.mock("./autmog/producer.js", () => ({
  runAutmogProducer: vi.fn(async () => ({
    enqueuedCount: 0,
    fetchedCount: 0,
    items: [],
    removedCompletedItemJobs: 0,
  })),
}));

vi.mock("./grimsmo/producer.js", () => ({
  runGrimsmoProducer: vi.fn(async () => ({
    archivedFetchedCount: 0,
    enqueuedCount: 0,
    fetchedCount: 0,
    inventoryFetchedCount: 0,
    items: [],
    removedCompletedItemJobs: 0,
  })),
}));

vi.mock("./matthew-martin/producer.js", () => ({
  runMatthewProducer: vi.fn(async () => ({
    fetchedCount: 0,
    enqueuedCount: 0,
    discoveredCount: 0,
    notFoundCount: 0,
    excludedCount: 0,
    unmappedCount: 0,
    deferredCount: 0,
    limitReached: 0,
    pausedUntil: 0,
    nextNumber: 1,
    highestObserved: 363,
  })),
}));

vi.mock("./queue/processor.js", () => ({
  runQueueProcessor: vi.fn(async () => ({
    images: {
      completed: 0,
      failed: 0,
      skipped: 0,
    },
    items: {
      completed: 1,
      failed: 0,
      skipped: 0,
    },
  })),
}));

vi.mock("./db/autmog.js", () => ({
  createScraperDb: vi.fn(),
  finishScraperRun: vi.fn(),
  startScraperRun: vi.fn(async () => ({
    id: 1000,
  })),
}));

describe("scraper jobs", () => {
  beforeEach(() => {
    vi.mocked(runAutmogProducer).mockResolvedValue({
      enqueuedCount: 0,
      fetchedCount: 0,
      items: [],
      removedCompletedItemJobs: 0,
    });
    vi.mocked(runGrimsmoProducer).mockResolvedValue({
      archivedFetchedCount: 0,
      enqueuedCount: 0,
      fetchedCount: 0,
      inventoryFetchedCount: 0,
      items: [],
      removedCompletedItemJobs: 0,
    });
    vi.mocked(startScraperRun).mockResolvedValue({
      id: 1000,
    } as Awaited<ReturnType<typeof startScraperRun>>);
    vi.mocked(finishScraperRun).mockResolvedValue({
      id: 1000,
    } as Awaited<ReturnType<typeof finishScraperRun>>);
  });

  afterEach(() => {
    vi.mocked(runMatthewProducer).mockClear();
    vi.mocked(finishScraperRun).mockReset();
    vi.mocked(startScraperRun).mockReset();
    vi.mocked(runAutmogProducer).mockReset();
    vi.mocked(runGrimsmoProducer).mockReset();
    vi.mocked(runQueueProcessor).mockReset();
  });

  it("exposes supported source keys", () => {
    expect(scraperSourceKeys).toContain(scraperSources.autmog);
    expect(scraperSourceKeys).toContain(scraperSources.grimsmoSaga);
    expect(scraperSourceKeys).toContain(scraperSources.grimsmoFjell);
  });

  it("runs a manual Autmog producer without dispatcher state", async () => {
    const context = createContext();
    await expect(
      runSourceProducerJob({
        context,
        logger: createNoopLogger(),
        source: scraperSources.autmog,
      }),
    ).resolves.toBeUndefined();
    expect(context.redis.get).not.toHaveBeenCalled();
    expect(context.redis.set).not.toHaveBeenCalled();
  });

  it("dispatches bounded daily discovery separately from manual backfill", async () => {
    const context = createContext();
    const logger = createNoopLogger();
    await runSourceProducerJob({
      context,
      logger,
      source: scraperSources.matthewMartin,
    });
    expect(runMatthewProducer).toHaveBeenLastCalledWith(
      expect.objectContaining({
        mode: "current",
        limit: 30,
        dryRun: false,
        signal: expect.any(AbortSignal),
      }),
    );
    await runMatthewProducerJob({
      context,
      logger,
      mode: "backfill",
      env: { APP_ENV: "production", SCRAPER_DRY_RUN: true } as Parameters<
        typeof runMatthewProducerJob
      >[0]["env"],
    });
    expect(runMatthewProducer).toHaveBeenLastCalledWith(
      expect.objectContaining({
        mode: "backfill",
        limit: undefined,
        dryRun: true,
      }),
    );
  });

  it("runs Grimsmo source producers", async () => {
    await expect(
      runSourceProducerJob({
        context: createContext(),
        env: {
          GRIMSMO_PROXY_URL: "https://proxy.example.com",
        } as Parameters<typeof runSourceProducerJob>[0]["env"],
        logger: createNoopLogger(),
        source: scraperSources.grimsmoSaga,
      }),
    ).resolves.toBeUndefined();
  });

  it("runs all source producers in source key order", async () => {
    await expect(
      runAllSourceProducerJobs({
        context: createContext(),
        env: {
          GRIMSMO_PROXY_URL: "https://proxy.example.com",
        } as Parameters<typeof runAllSourceProducerJobs>[0]["env"],
        logger: createNoopLogger(),
      }),
    ).resolves.toBeUndefined();

    expect(runAutmogProducer).toHaveBeenCalledTimes(1);
    expect(runGrimsmoProducer).toHaveBeenCalledTimes(4);
    expect(runGrimsmoProducer).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        source: scraperSources.grimsmoFjell,
      }),
    );
    expect(runGrimsmoProducer).toHaveBeenNthCalledWith(
      4,
      expect.objectContaining({
        source: scraperSources.grimsmoSaga,
      }),
    );
  });

  it("marks active producer runs failed when interrupted", async () => {
    vi.mocked(runGrimsmoProducer).mockImplementationOnce(
      ({ signal }) =>
        new Promise((_, reject) => {
          signal?.addEventListener("abort", () => {
            reject(signal.reason);
          });
        }),
    );

    const promise = runSourceProducerJob({
      context: createContext(),
      logger: createNoopLogger(),
      source: scraperSources.grimsmoSaga,
    });

    await vi.waitFor(() => {
      expect(runGrimsmoProducer).toHaveBeenCalledOnce();
    });
    process.emit("SIGINT", "SIGINT");

    await expect(promise).rejects.toBeInstanceOf(
      ScraperCommandInterruptedError,
    );
    expect(finishScraperRun).toHaveBeenCalledWith(
      expect.anything(),
      1000,
      expect.objectContaining({
        errorMessage: "Scraper command interrupted by SIGINT.",
        status: "failed",
      }),
    );
  });

  it("skips empty queue processor runs before creating scraper runs", async () => {
    const context = createContext({
      images: { active: 0, delayed: 0, waiting: 0 },
      items: { active: 0, delayed: 0, waiting: 0 },
    });

    await expect(
      runQueueProcessorJob({
        context,
        env: createQueueEnv(),
        logger: createNoopLogger(),
      }),
    ).resolves.toBeUndefined();

    expect(startScraperRun).not.toHaveBeenCalled();
    expect(runQueueProcessor).not.toHaveBeenCalled();
  });

  it("records queue processor runs when actionable jobs exist", async () => {
    const context = createContext({
      images: { active: 0, delayed: 0, waiting: 0 },
      items: { active: 0, delayed: 0, waiting: 1 },
    });

    await expect(
      runQueueProcessorJob({
        context,
        env: createQueueEnv(),
        logger: createNoopLogger(),
      }),
    ).resolves.toBeUndefined();

    expect(startScraperRun).toHaveBeenCalledWith(expect.anything(), {
      jobType: "processor",
      source: "queue",
    });
    expect(runQueueProcessor).toHaveBeenCalledOnce();
  });
});

/**
 * Creates scraper resources with configurable queue counts for job tests.
 *
 * @param counts - Actionable counts returned by the item and image queues.
 * @returns A test scraper job context.
 */
function createContext(
  counts = {
    images: { active: 0, delayed: 0, waiting: 0 },
    items: { active: 0, delayed: 0, waiting: 0 },
  },
): ScraperJobContext {
  return {
    close: vi.fn(),
    db: {} as ScraperJobContext["db"],
    imageFolderPrefix: "images/dev",
    imageStorage: {} as ScraperJobContext["imageStorage"],
    queues: {
      close: vi.fn(),
      images: {
        counts: vi.fn(async () => ({ ...counts.images, failed: 0 })),
      } as unknown as ScraperJobContext["queues"]["images"],
      items: {
        counts: vi.fn(async () => ({ ...counts.items, failed: 0 })),
      } as unknown as ScraperJobContext["queues"]["items"],
    },
    redis: {
      get: vi.fn(),
      set: vi.fn(),
    } as unknown as ScraperJobContext["redis"],
  };
}

/**
 * Creates deterministic queue batch and concurrency settings for tests.
 *
 * @returns A partial validated queue environment.
 */
function createQueueEnv() {
  return {
    SCRAPER_IMAGE_BATCH_SIZE: 10,
    SCRAPER_ITEM_BATCH_SIZE: 10,
    SCRAPER_QUEUE_CONCURRENCY: 1,
  } as Parameters<typeof runQueueProcessorJob>[0]["env"];
}
