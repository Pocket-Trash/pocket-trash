import { type Logger, loggerMessages } from "@package/logger";
import { hashObject } from "../lib/hash.js";
import { enqueueScraperJobs, type ScraperQueues } from "../queue/queues.js";
import { scraperSources } from "../scraper-types.js";
import {
  matthewArchiveIndexes,
  matthewCurrentIndexes,
  matthewHistoricalSeeds,
  matthewKnownMissingUrl,
  matthewModernSeeds,
  matthewObservedNumber,
} from "./inventory.js";
import { normalizeMatthewPage } from "./normalize.js";
import {
  MatthewRequestLimitError,
  type MatthewSourceClient,
} from "./source.js";
import type {
  MatthewCandidate,
  MatthewCheckpoint,
  MatthewCheckpointStore,
  MatthewCrawlMode,
  MatthewOutcome,
} from "./state.js";
import { isMatthewSourceUrl, matthewOriginalUrl } from "./urls.js";

/** Dependencies for one current discovery or resumable historical backfill invocation. */
export type MatthewProducerOptions = {
  /** Persistent discovery state and per-mode coordination. */
  store: MatthewCheckpointStore;
  /** Budgeted public-source reader with an optional development request cap. */
  client: Pick<MatthewSourceClient, "read">;
  /** Portable item queue; dry run does not enqueue. */
  queues: Pick<ScraperQueues, "items">;
  /** Structured source lifecycle logger. */
  logger: Logger;
  /** Current discovery or the explicitly requested historical enumeration. */
  mode: MatthewCrawlMode;
  /** Whether catalog jobs and persistent discovery writes are disabled. */
  dryRun: boolean;
  /** Maximum candidates processed outside production, including absent/excluded pages. */
  limit?: number;
  /** Cooperative process cancellation signal. */
  signal?: AbortSignal;
  /** Injectable UTC epoch clock for retry and resume tests.
   * @returns Current UTC epoch milliseconds.
   */
  now?: () => number;
};

/** Discovers public links first, then resumes numeric probes; confirmed 404s always advance.
 * @param options - Crawl mode, budgeted source, queue, checkpoint, and logging boundaries.
 * @returns Bounded run counts and the next historical cursor.
 * @rejects When cancellation, queue delivery, or persistent state fails.
 */
export async function runMatthewProducer(options: MatthewProducerOptions) {
  const now = options.now ?? Date.now;
  /** Processes the invocation-local cursor under its mode lease.
   * @returns Discovery, verification, and resume counts.
   * @rejects When cancellation, queue delivery, or checkpoint persistence fails.
   */
  const execute = async () => {
    const saved = await options.store.load(options.mode);
    const state: MatthewCheckpoint = saved
      ? structuredClone(saved)
      : initialCheckpoint(options.mode);
    if (options.mode === "backfill") {
      const current = await options.store.load("current");
      state.highestObserved = Math.max(
        state.highestObserved,
        current?.highestObserved ?? 0,
      );
    } else if (state.pending.length === 0) {
      state.pending = [...matthewCurrentIndexes, ...matthewModernSeeds].map(
        (candidate) => ({ ...candidate }),
      );
      state.visited = [];
    }
    const stats = {
      fetchedCount: 0,
      enqueuedCount: 0,
      discoveredCount: 0,
      notFoundCount: 0,
      excludedCount: 0,
      unmappedCount: 0,
      deferredCount: 0,
      limitReached: 0,
      pausedUntil: 0,
      nextNumber: state.nextNumber,
      highestObserved: state.highestObserved,
    };
    if (state.pausedUntil > now())
      return { ...stats, pausedUntil: state.pausedUntil };
    state.pausedUntil = 0;
    while (stats.fetchedCount < (options.limit ?? Number.POSITIVE_INFINITY)) {
      options.signal?.throwIfAborted();
      const numeric = state.pending.length === 0;
      if (
        numeric &&
        (options.mode === "current" || state.nextNumber > state.highestObserved)
      )
        break;
      const candidate = state.pending[0] ?? numericCandidate(state.nextNumber);
      if (state.visited.includes(candidate.url)) {
        if (numeric) state.nextNumber += 1;
        else state.pending.shift();
        continue;
      }
      const previous = state.outcomes[candidate.url];
      if (previous?.retryAt && previous.retryAt > now()) {
        stats.pausedUntil = previous.retryAt;
        break;
      }
      let response;
      try {
        response = await options.client.read(candidate.url);
      } catch (error) {
        if (error instanceof MatthewRequestLimitError) {
          stats.limitReached = 1;
          break;
        }
        throw error;
      }
      options.signal?.throwIfAborted();
      stats.fetchedCount += 1;
      const outcome: MatthewOutcome = {
        candidate,
        status: response.status === "ok" ? "discovered" : response.status,
        attempts: previous?.status === "transient" ? previous.attempts + 1 : 1,
        checkedAt: now(),
        retryAt: null,
        httpStatus: response.httpStatus,
        sourceId: previous?.sourceId ?? null,
        serialNumber: previous?.serialNumber ?? null,
        detailsHash: previous?.detailsHash ?? null,
        resolvedUrl: isMatthewSourceUrl(response.url) ? response.url : null,
        observation: previous?.observation ?? null,
        verifiedAt: previous?.verifiedAt ?? null,
      };
      if (response.status === "transient") {
        outcome.status =
          outcome.attempts >= 3 ? "transient-exhausted" : "transient";
        outcome.retryAt = now() + (response.retryAfterMs ?? 60_000);
        state.pausedUntil = outcome.retryAt;
        state.outcomes[candidate.url] = outcome;
        if (outcome.status === "transient-exhausted")
          completeCandidate(state, candidate, numeric);
        if (!options.dryRun) await options.store.save(options.mode, state);
        options.logger.warn(loggerMessages.scraper.source.candidateDeferred, {
          attributes: {
            source: scraperSources.matthewMartin,
            sourceUrlHash: hashObject(candidate.url),
            httpStatus: response.httpStatus,
            attempts: outcome.attempts,
            retryAt: outcome.retryAt,
          },
        });
        stats.deferredCount += 1;
        stats.pausedUntil = outcome.retryAt;
        break;
      }
      if (response.status === "ok" && response.body !== undefined) {
        const originalUrl = matthewOriginalUrl(response.url);
        const links = discoverMatthewLinks(response.body, {
          ...candidate,
          url: response.url,
          originalUrl,
        });
        for (const link of links) {
          if (
            !state.visited.includes(link.url) &&
            !state.pending.some((pending) => pending.url === link.url)
          ) {
            state.pending.push(link);
            stats.discoveredCount += 1;
          }
        }
        if (candidate.kind === "product") {
          const item = normalizeMatthewPage({
            html: response.body,
            url: originalUrl,
            archived: new URL(response.url).hostname === "web.archive.org",
            ...(new URL(response.url).hostname === "web.archive.org"
              ? { archiveUrl: response.url }
              : {}),
          });
          if (item) {
            outcome.status = item.verification;
            outcome.sourceId = item.sourceId;
            outcome.serialNumber = item.serialNumber;
            outcome.detailsHash = item.detailsHash;
            outcome.observation = item;
            outcome.verifiedAt = now();
            state.highestObserved = Math.max(
              state.highestObserved,
              item.serialNumber ?? 0,
            );
            if (!options.dryRun) {
              await enqueueScraperJobs(options.queues.items, [
                {
                  id: `matthew-martin--fountain--${encodeURIComponent(item.sourceId)}--${encodeURIComponent(item.detailsHash)}`,
                  name: "matthew.fountainPen",
                  payload: {
                    source: scraperSources.matthewMartin,
                    type: "matthew.fountainPen",
                    item,
                  },
                },
              ]);
              stats.enqueuedCount += 1;
            }
            if (item.unmappedTerms.length) {
              stats.unmappedCount += item.unmappedTerms.length;
              options.logger.warn(loggerMessages.scraper.source.unmappedTerms, {
                attributes: {
                  source: scraperSources.matthewMartin,
                  sourceId: item.sourceId,
                  family: item.family,
                  terms: item.unmappedTerms,
                },
              });
            }
          } else {
            outcome.status = "excluded";
            stats.excludedCount += 1;
          }
        }
      }
      if (outcome.status === "not-found" || outcome.status === "soft-404")
        stats.notFoundCount += 1;
      state.outcomes[candidate.url] = outcome;
      completeCandidate(state, candidate, numeric);
      if (!options.dryRun) await options.store.save(options.mode, state);
      options.logger.info(loggerMessages.scraper.source.candidateCompleted, {
        attributes: {
          source: scraperSources.matthewMartin,
          sourceUrlHash: hashObject(candidate.url),
          discovery: candidate.discovery,
          verification: outcome.status,
          httpStatus: outcome.httpStatus,
          serialNumber: outcome.serialNumber,
        },
      });
    }
    if (!options.dryRun) await options.store.save(options.mode, state);
    stats.nextNumber = state.nextNumber;
    stats.highestObserved = state.highestObserved;
    return stats;
  };
  return options.dryRun
    ? await execute()
    : await options.store.withLease(options.mode, execute);
}

/** Restores reviewed discovery hints without treating them as fresh origin checks.
 * @param mode - Requested crawl mode.
 * @returns The initial queue, observed bound, and prior confirmed failed candidate.
 */
function initialCheckpoint(mode: MatthewCrawlMode): MatthewCheckpoint {
  const state: MatthewCheckpoint = {
    version: 1,
    nextNumber: 1,
    pausedUntil: 0,
    highestObserved: matthewObservedNumber,
    pending:
      mode === "current"
        ? [...matthewCurrentIndexes, ...matthewModernSeeds].map(
            (candidate) => ({ ...candidate }),
          )
        : [
            ...matthewCurrentIndexes,
            ...matthewArchiveIndexes,
            ...matthewHistoricalSeeds,
            ...matthewModernSeeds,
          ].map((candidate) => ({ ...candidate })),
    outcomes: {},
    visited: [],
  };
  if (mode === "backfill") {
    const candidate = {
      ...numericCandidate(250),
      url: matthewKnownMissingUrl,
      originalUrl: matthewKnownMissingUrl,
      discovery: "saved-confirmed-404",
    };
    state.outcomes[candidate.url] = {
      candidate,
      status: "not-found",
      attempts: 0,
      checkedAt: 0,
      retryAt: null,
      httpStatus: 404,
      sourceId: null,
      serialNumber: null,
      detailsHash: null,
      resolvedUrl: candidate.url,
      observation: null,
      verifiedAt: null,
    };
    state.visited.push(candidate.url);
  }
  return state;
}

/** Advances only after a completed outcome or exhausted transient retry budget.
 * @param state - Mutable invocation-local checkpoint.
 * @param candidate - Completed public source candidate.
 * @param numeric - Whether this candidate came from the numeric cursor.
 */
function completeCandidate(
  state: MatthewCheckpoint,
  candidate: MatthewCandidate,
  numeric: boolean,
): void {
  state.visited.push(candidate.url);
  if (numeric) state.nextNumber += 1;
  else state.pending.shift();
}

/** Generates the confirmed simple numeric URL pattern, never random suffix guesses.
 * @param number - Next source-observed numeric candidate.
 * @returns The candidate without asserting its historical existence.
 */
function numericCandidate(number: number): MatthewCandidate {
  const url = `https://www.matthewmartinmakes.com/shop/p/og1-${number}`;
  return {
    url,
    originalUrl: url,
    kind: "product",
    provenance: "origin",
    discovery: "numeric-probe",
    observedNumber: number,
  };
}

/** Extracts only published storefront/sitemap/archive links within the approved boundary.
 * @param body - Public HTML or XML source.
 * @param parent - Discovery provenance and archive context.
 * @returns Unique supported candidates, retaining archived versus live provenance.
 */
export function discoverMatthewLinks(
  body: string,
  parent: MatthewCandidate,
): MatthewCandidate[] {
  const values = [
    ...body.matchAll(
      /\bhref\s*=\s*["']([^"']+)["']|<loc\b[^>]*>([^<]+)<\/loc>/giu,
    ),
  ].flatMap((match) => match[1] ?? match[2] ?? []);
  const result = new Map<string, MatthewCandidate>();
  for (const value of values) {
    try {
      const raw = value.replace(/&amp;/gu, "&");
      let fetched = new URL(
        raw,
        parent.provenance === "archive" && raw.startsWith("/web/")
          ? parent.url
          : parent.originalUrl,
      );
      let original = fetched;
      if (fetched.hostname === "web.archive.org") {
        const archived = fetched.pathname.match(
          /^\/web\/[^/]+\/(https?:\/\/.+)$/u,
        )?.[1];
        if (!archived) continue;
        original = new URL(archived + fetched.search);
      } else if (parent.provenance === "archive") {
        const prefix = parent.url.match(
          /^(https:\/\/web\.archive\.org\/web\/[^/]+\/)/u,
        )?.[1];
        if (!prefix) continue;
        fetched = new URL(`${prefix}${original.href}`);
      }
      fetched.hash = "";
      original.hash = "";
      if (!isMatthewSourceUrl(fetched.href)) continue;
      const product = /\/shop\/p\/[^/]+|\/theshop\/[^/]+/u.test(
        original.pathname,
      );
      const index = /\/sitemap[^/]*\.xml$|^\/shop\/?$|^\/theshop\/?$/u.test(
        original.pathname,
      );
      if (!product && !index) continue;
      result.set(fetched.href, {
        url: fetched.href,
        originalUrl: original.href,
        kind: product ? "product" : "index",
        provenance:
          fetched.hostname === "web.archive.org" ? "archive" : "origin",
        discovery: /<loc\b/iu.test(body)
          ? "published-sitemap"
          : "published-link",
        observedNumber: null,
      });
    } catch {
      /* Ignore malformed links; they provide no source evidence. */
    }
  }
  return [...result.values()];
}
