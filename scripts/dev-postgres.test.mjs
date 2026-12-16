import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  parseDatabaseName,
  postgresImage,
  proxyImage,
} from "./dev-postgres.mjs";

test("accepts only local development database names", () => {
  assert.equal(parseDatabaseName("pocket_trash"), "pocket_trash");
  assert.equal(parseDatabaseName("pocket_trash_eng500"), "pocket_trash_eng500");
  for (const name of [
    undefined,
    "postgres",
    "pocket_trash_",
    "pocket_trash_ENG500",
    'pocket_trash"; DROP DATABASE postgres; --',
  ])
    assert.throws(() => parseDatabaseName(name), /local database name/u);
});

test("uses the same images as mutation E2E", () => {
  const compose = readFileSync(
    new URL("./e2e-postgres.compose.yml", import.meta.url),
    "utf8",
  );
  for (const image of [postgresImage, proxyImage])
    assert.ok(compose.includes(image.split("@")[1]), image);
});

test("drop refuses other databases before it calls the engine", (context) => {
  const directory = mkdtempSync(join(tmpdir(), "dev-postgres-"));
  context.after(() => rmSync(directory, { recursive: true }));
  writeFileSync(join(directory, "podman"), "#!/bin/sh\necho CALLED >&2\n", {
    mode: 0o700,
  });
  const result = spawnSync(
    process.execPath,
    ["scripts/dev-postgres.mjs", "drop", "postgres"],
    {
      encoding: "utf8",
      env: { CONTAINER_ENGINE: "podman", PATH: directory },
    },
  );
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Expected a local database name/u);
  assert.doesNotMatch(result.stderr, /CALLED/u);
});
