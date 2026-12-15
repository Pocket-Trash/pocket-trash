import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createEngineError, getContainerEngine } from "./container-engine.mjs";

/**
 * Creates a PATH directory holding the named executables.
 *
 * @param context - Test context that removes the directory.
 * @param names - Executable names to create.
 * @returns The directory path.
 */
function createPath(context, ...names) {
  const directory = mkdtempSync(join(tmpdir(), "container-engine-"));
  context.after(() => rmSync(directory, { recursive: true }));
  for (const name of names)
    writeFileSync(join(directory, name), "#!/bin/sh\n", { mode: 0o700 });
  return directory;
}

test("prefers Docker, then Podman", (context) => {
  const both = createPath(context, "docker", "podman");
  assert.equal(getContainerEngine({ PATH: both }), "docker");
  assert.equal(
    getContainerEngine({ PATH: createPath(context, "podman") }),
    "podman",
  );
  assert.equal(
    getContainerEngine({ CONTAINER_ENGINE: "podman", PATH: both }),
    "podman",
  );
});

test("rejects a missing or unsupported engine", (context) => {
  assert.throws(
    () => getContainerEngine({ PATH: createPath(context) }),
    /need Docker or Podman/u,
  );
  assert.throws(
    () => getContainerEngine({ CONTAINER_ENGINE: "lxc" }),
    /must be docker or podman/u,
  );
});

test("a stopped Docker names the Podman override and keeps its output", () => {
  const error = createEngineError("docker", new Error("daemon is down"));
  assert.match(error.message, /daemon is down/u);
  assert.match(error.message, /CONTAINER_ENGINE=podman/u);
});
