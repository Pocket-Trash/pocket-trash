import { accessSync, constants } from "node:fs";
import { delimiter, join } from "node:path";

/**
 * Selects the container CLI for local infrastructure.
 *
 * Docker comes first so existing containers and their data stay in use.
 *
 * @param env - Environment providing `CONTAINER_ENGINE` and `PATH`.
 * @returns The executable name to run.
 * @throws When `CONTAINER_ENGINE` is unsupported or no engine is installed.
 */
export function getContainerEngine(env = process.env) {
  const selected = env.CONTAINER_ENGINE?.trim();
  if (selected) {
    if (selected !== "docker" && selected !== "podman")
      throw new Error("CONTAINER_ENGINE must be docker or podman.");
    return selected;
  }
  const engine = ["docker", "podman"].find((name) => isOnPath(name, env.PATH));
  if (!engine)
    throw new Error(
      "Local containers need Docker or Podman. See docs/docker.md.",
    );
  return engine;
}

/**
 * Explains how to recover when the selected engine does not respond.
 *
 * @param engine - Selected container CLI.
 * @param cause - Failure reported by the CLI.
 * @returns An error carrying the CLI output and the next step.
 */
export function createEngineError(engine, cause) {
  const detail = cause instanceof Error ? cause.message.trim() : String(cause);
  const hint =
    engine === "docker"
      ? "Start Docker/OrbStack, or set CONTAINER_ENGINE=podman to use Podman."
      : "Check that `podman info` works.";
  return new Error(`${engine} failed: ${detail}\n${hint}`, { cause });
}

/**
 * Tests whether an executable exists on a search path.
 *
 * @param name - Executable name.
 * @param path - `PATH` value to search.
 * @returns Whether a directory on the path holds the executable.
 */
function isOnPath(name, path = "") {
  return path.split(delimiter).some((directory) => {
    if (!directory) return false;
    try {
      accessSync(join(directory, name), constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
}
