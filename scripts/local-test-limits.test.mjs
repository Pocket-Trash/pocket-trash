import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { acquireTestLock } from "./local-test-limits.ts";

/**
 * Reads the limits a Vitest config would receive with the given CI value.
 *
 * @param {string | undefined} value - CI value, or `undefined` to leave it unset.
 * @returns {{globalSetup?: string[], maxWorkers?: number}} Limits for that environment.
 */
function limitsWithCi(value) {
  const env = { ...process.env, CI: value };
  if (!value) delete env.CI;
  const output = execFileSync(
    process.execPath,
    [
      ...["--import", "tsx", "--input-type=module", "--eval"],
      'import { localTestLimits } from "./scripts/local-test-limits.ts"; console.log(JSON.stringify(localTestLimits));',
    ],
    {
      cwd: new URL("../", import.meta.url),
      encoding: "utf8",
      env,
    },
  );
  return JSON.parse(output);
}

test("leaves CI test settings unchanged", () => {
  assert.deepEqual(limitsWithCi("true"), {});
});

test("limits workers and applies the cap and lock locally", () => {
  const limits = limitsWithCi(undefined);
  assert.equal(limits.maxWorkers, 4);
  assert.match(limits.globalSetup[0], /scripts\/local-test-limits\.ts$/u);
});

test("makes a second test run wait for the first", {
  skip: process.platform !== "linux",
}, async () => {
  const name = `pocket-trash-tests-${process.pid}`;
  const first = await acquireTestLock(name);
  let acquired = false;
  const second = acquireTestLock(name).then((lock) => {
    acquired = true;
    return lock;
  });
  await delay(400);
  assert.equal(acquired, false);
  first.close();
  (await second).close();
});
