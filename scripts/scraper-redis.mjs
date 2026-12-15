import { spawn } from "node:child_process";
import { createEngineError, getContainerEngine } from "./container-engine.mjs";

/** Stable container name for the local scraper Redis instance. */
export const scraperRedisContainerName = "pocket-trash-scraper-redis";

/**
 * Resolves the expected local scraper Redis port.
 *
 * @param env - Environment variables that may override the default port.
 * @returns The configured port or `4008`.
 */
export function getScraperRedisPort(env = process.env) {
  return env.SCRAPER_REDIS_PORT ?? "4008";
}

/**
 * Resolves the scraper Redis connection URL.
 *
 * @param env - Environment variables that may provide a URL or port.
 * @returns The configured URL or a localhost URL using the scraper port.
 */
export function getScraperRedisUrl(env = process.env) {
  return env.REDIS_URL ?? `redis://localhost:${getScraperRedisPort(env)}`;
}

/**
 * Creates or starts the local scraper Redis container and validates its port.
 *
 * @param options - Container startup options.
 * @param options.env - Environment variables used to resolve defaults.
 * @param options.redisPort - Expected host port for Redis.
 * @returns A promise that settles when the container is ready.
 * @rejects When the container engine fails or the existing container uses another port.
 */
export async function ensureScraperRedisContainer({
  env = process.env,
  redisPort = getScraperRedisPort(env),
} = {}) {
  const engine = getContainerEngine(env);
  const existing = await capture(engine, [
    "ps",
    "-a",
    "--filter",
    `name=^/${scraperRedisContainerName}$`,
    "--format",
    "{{.Names}} {{.Status}}",
  ]).catch((error) => {
    throw createEngineError(engine, error);
  });

  if (!existing.trim()) {
    try {
      await capture(
        engine,
        [
          "run",
          "--name",
          scraperRedisContainerName,
          "-p",
          `127.0.0.1:${redisPort}:6379`,
          "-d",
          "docker.io/library/redis:8.2.1",
          "redis-server",
          "--appendonly",
          "yes",
          "--appendfsync",
          "everysec",
        ],
        300_000,
      );
    } catch (error) {
      // A concurrent app may have created the same container after our lookup.
      const created = await capture(engine, [
        "ps",
        "-a",
        "--filter",
        `name=^/${scraperRedisContainerName}$`,
        "--format",
        "{{.Names}}",
      ]);
      if (!created.trim())
        throw new Error(
          `Cannot start local Redis on port ${redisPort}. Check SCRAPER_REDIS_PORT.\n${error.message}`,
          { cause: error },
        );
      await runCommand(engine, ["start", scraperRedisContainerName]);
    }
  }

  if (existing.trim() && !existing.includes("Up ")) {
    await runCommand(engine, ["start", scraperRedisContainerName]);
  }

  await assertScraperRedisPort(engine, redisPort);
}

/**
 * Runs a command with inherited terminal I/O.
 *
 * @param command - Executable name or path.
 * @param args - Command arguments.
 * @param env - Environment passed to the child process.
 * @returns A promise that resolves after a successful exit.
 * @rejects When the process cannot start or exits unsuccessfully.
 */
export function runCommand(command, args, env = process.env) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      env,
      stdio: "inherit",
    });

    /** Forwards terminal shutdown without stopping the persistent Redis container. */
    const interrupt = () => {
      child.kill("SIGINT");
    };
    /** Forwards orchestrator shutdown to the wrapped development process. */
    const terminate = () => {
      child.kill("SIGTERM");
    };
    process.on("SIGINT", interrupt);
    process.on("SIGTERM", terminate);
    /** Removes signal listeners when the wrapped process settles. */
    const cleanup = () => {
      process.off("SIGINT", interrupt);
      process.off("SIGTERM", terminate);
    };

    child.on("error", (error) => {
      cleanup();
      reject(error);
    });
    child.on("close", (code) => {
      cleanup();
      if (code === 0) {
        resolve();
        return;
      }

      reject(new Error(`${command} exited with ${code ?? "null"}`));
    });
  });
}

/**
 * Writes a caught script failure to standard error.
 *
 * @param error - The caught failure value.
 */
export function printScriptError(error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${message}\n`);
}

/**
 * Runs a command and captures its standard output.
 *
 * @param command - Executable name or path.
 * @param args - Command arguments.
 * @param timeout - Maximum command duration in milliseconds; image downloads need longer.
 * @returns A promise for captured standard output.
 * @rejects When the process cannot start or exits unsuccessfully.
 */
export function capture(command, args, timeout = 10_000) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: ["ignore", "pipe", "pipe"],
      timeout,
    });
    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) {
        resolve(stdout);
        return;
      }

      reject(new Error(stderr || `${command} exited with ${code ?? "null"}`));
    });
  });
}

/**
 * Verifies that the scraper Redis container exposes the expected host port.
 *
 * @param engine - Selected container CLI.
 * @param expectedPort - Required host port.
 * @returns A promise that resolves when the mapping matches.
 * @rejects When the container engine fails or the mapping differs.
 */
async function assertScraperRedisPort(engine, expectedPort) {
  const portOutput = await capture(engine, [
    "port",
    scraperRedisContainerName,
    "6379/tcp",
  ]);
  const hostPorts = getHostPorts(portOutput);

  if (hostPorts.includes(expectedPort)) {
    return;
  }

  throw new Error(
    [
      `Existing container "${scraperRedisContainerName}" is mapped to host port ${hostPorts.join(", ") || "unknown"}, but the scraper expects ${expectedPort}.`,
      "Port mappings cannot change on an existing container.",
      "",
      "Do not remove the container unless you intend to discard its local state.",
      "",
      "To keep using the existing container, run scraper commands with matching env:",
      `  SCRAPER_REDIS_PORT=${hostPorts[0] ?? "6379"} REDIS_URL=redis://localhost:${hostPorts[0] ?? "6379"} pnpm scraper:scrape -- autmog`,
    ].join("\n"),
  );
}

/**
 * Extracts unique host ports from container port output.
 *
 * @param portOutput - Container port mapping output.
 * @returns Host port strings in encounter order.
 */
function getHostPorts(portOutput) {
  return [
    ...new Set(
      portOutput
        .trim()
        .split("\n")
        .map((line) => line.match(/:(\d+)$/)?.[1])
        .filter(Boolean),
    ),
  ];
}
