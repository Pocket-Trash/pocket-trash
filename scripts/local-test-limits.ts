import { type ExecFileSyncOptions, execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import type { TestProject } from "vitest/node";

/** Memory shared by all local test runs, across every worktree and session. */
const memoryLimit = "10G";

/** systemd slice that holds every local test process. */
const sliceName = "pockettrashtests.slice";

/** Marks processes whose Vitest parent already applied the limits. */
const appliedVariable = "POCKET_TRASH_TEST_LIMITS_APPLIED";

/** Vitest options that bound local memory use. Empty in CI, which sets its own. */
export const localTestLimits = process.env.CI
  ? {}
  : { globalSetup: [fileURLToPath(import.meta.url)], maxWorkers: 4 };

/**
 * Moves this process, and the workers it starts later, under the shared memory cap.
 *
 * @rejects When systemd cannot apply the cap.
 */
async function capMemory() {
  const options: ExecFileSyncOptions = {
    stdio: ["ignore", "ignore", "pipe"],
  };
  execFileSync(
    "systemctl",
    [
      ...["--user", "set-property", "--runtime", sliceName],
      ...[`MemoryMax=${memoryLimit}`, "MemorySwapMax=0"],
    ],
    options,
  );
  execFileSync(
    "busctl",
    [
      ...["--user", "call", "org.freedesktop.systemd1"],
      ...["/org/freedesktop/systemd1", "org.freedesktop.systemd1.Manager"],
      ...["StartTransientUnit", "ssa(sv)a(sa(sv))"],
      ...[`pockettrashtests-${process.pid}.scope`, "fail", "3"],
      ...["PIDs", "au", "1", String(process.pid)],
      ...["Slice", "s", sliceName],
      // Kill only the process over the limit, so Vitest can report the failure.
      ...["OOMPolicy", "s", "continue", "0"],
    ],
    options,
  );
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (readFileSync("/proc/self/cgroup", "utf8").includes(sliceName)) return;
    await delay(20);
  }
  throw new Error(`systemd did not move the process into ${sliceName}`);
}

/**
 * Waits until no other process holds the named lock.
 *
 * The lock is a Linux abstract socket, so the kernel releases it when the holder
 * exits, even after a crash.
 *
 * @param name - Machine-wide lock name.
 * @returns Server that holds the lock until it closes.
 * @rejects When the socket fails for a reason other than being in use.
 */
export async function acquireTestLock(name: string) {
  for (let waiting = false; ; waiting = true) {
    const server = await new Promise<Server | undefined>((resolve, reject) => {
      const candidate = createServer();
      candidate.once("error", (error: NodeJS.ErrnoException) => {
        if (error.code === "EADDRINUSE") resolve(undefined);
        else reject(error);
      });
      candidate.listen(`\0${name}`, () => resolve(candidate));
    });
    if (server) return server.unref();
    if (!waiting) console.log("Waiting for another local test run to finish.");
    await delay(250);
  }
}

/**
 * Caps memory and waits for other suites before Vitest starts its workers.
 *
 * @param project - Vitest project being set up.
 * @returns Teardown that releases the lock, when one was taken.
 */
export default async function setup(project: TestProject) {
  if (process.platform !== "linux" || process.env[appliedVariable]) return;
  process.env[appliedVariable] = "1";

  try {
    await capMemory();
  } catch (error) {
    console.warn("Local tests are running without a memory cap.", error);
  }

  // A watcher never finishes, so it would block every other run.
  if (project.config.watch) return;
  const lock = await acquireTestLock("pocket-trash-tests");
  return () => void lock.close();
}
