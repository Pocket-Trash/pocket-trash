import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { parse } from "yaml";

/** Root package manifest that pins the Node runtime. */
const pkg = JSON.parse(readFileSync("package.json", "utf8"));
/** Exact Node version pnpm downloads and runs scripts with. */
const pinned = pkg.devEngines?.runtime?.version;
/** Shared CI action that sets up Node before every pnpm install. */
const setupAction = ".github/actions/setup-dependencies/action.yml";
/** Workflows that run another repository's code on that repository's Node version. */
const externalRuntimes = new Set([
  // Runs pr-review-tool's promoted `current-release`, which pins its own Node.
  "pr-visuals-credentials.yml",
]);

test("pnpm pins one exact Node version inside the engines range", () => {
  assert.deepEqual(pkg.devEngines.runtime, {
    name: "node",
    version: pinned,
    onFail: "download",
  });
  assert.match(pinned, /^24\.\d+\.\d+$/u);
  const [, minor, patch] = pinned.split(".").map(Number);
  const [, minimumMinor, minimumPatch] = /^>=24\.(\d+)\.(\d+) <25$/u
    .exec(pkg.engines.node)
    .map(Number);
  assert.ok(
    minor > minimumMinor || (minor === minimumMinor && patch >= minimumPatch),
    `${pinned} satisfies ${pkg.engines.node}`,
  );
});

test("scripts run on the pinned Node version", () => {
  // `pnpm test:workflows` runs this file, so pnpm must have started the pinned Node.
  if (process.env.npm_lifecycle_event === "test:workflows") {
    assert.equal(process.version, `v${pinned}`);
  }
});

test("CI sets up the same Node version pnpm pins", () => {
  const action = parse(readFileSync(setupAction, "utf8"));
  const setupNode = action.runs.steps.find((step) =>
    step.uses?.startsWith("actions/setup-node@"),
  );
  assert.equal(String(setupNode.with["node-version"]), pinned);
});

test("every workflow that sets up Node uses the pinned version", () => {
  const workflows = ".github/workflows/";
  const versions = readdirSync(workflows)
    .filter((name) => name.endsWith(".yml") && !externalRuntimes.has(name))
    .flatMap((name) =>
      [
        ...readFileSync(`${workflows}${name}`, "utf8").matchAll(
          /node-version:\s*["']?([^\s"']+)/gu,
        ),
      ].map((match) => `${name}: ${match[1]}`),
    );
  assert.ok(versions.length > 0);
  for (const entry of versions) {
    assert.ok(entry.endsWith(`: ${pinned}`), `${entry} should be ${pinned}`);
  }
});

test("workflows that run pnpm set up Node through the shared action", () => {
  const workflows = ".github/workflows/";
  for (const name of readdirSync(workflows)) {
    if (!name.endsWith(".yml")) continue;
    const source = readFileSync(`${workflows}${name}`, "utf8");
    if (!/\bpnpm\b/u.test(source)) continue;
    assert.ok(
      source.includes("./.github/actions/setup-dependencies"),
      `${name} runs pnpm without the shared setup action`,
    );
    assert.doesNotMatch(
      source,
      /actions\/setup-node@/u,
      `${name} sets up its own Node version`,
    );
  }
});
