import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { createEngineError, getContainerEngine } from "./container-engine.mjs";
import { capture, printScriptError } from "./scraper-redis.mjs";

/** Container and data volume name for local development databases. */
const postgresName = "pocket-trash-postgres";
/** Container serving the Neon driver's WebSocket protocol for that Postgres. */
const proxyName = "pocket-trash-postgres-proxy";
/** Postgres image, pinned to the version the mutation E2E suite uses. */
export const postgresImage =
  "docker.io/library/postgres:17@sha256:3b0cda93be7c8dba2ed484d19393d93845dc3dafb88973e248ba8e6d99d784e1";
/** WebSocket proxy image, pinned to the version the mutation E2E suite uses. */
export const proxyImage =
  "ghcr.io/neondatabase/wsproxy@sha256:7f2e2149aa6a57ba382a140102fba44f5053f3e44389ccc18adcecf896054efb";
/** Image downloads need longer than other container commands. */
const downloadTimeout = 300_000;

/**
 * Accepts only database names that local development owns.
 *
 * @param name - Requested database name.
 * @returns The same name, safe to quote in SQL.
 * @throws When the name is not a local development database.
 */
export function parseDatabaseName(name = "") {
  if (!/^pocket_trash(?:_[a-z0-9]+)?$/u.test(name))
    throw new Error(
      "Expected a local database name: pocket_trash or pocket_trash_<selector>.",
    );
  return name;
}

/**
 * Starts local Postgres and its proxy, then checks the selected database.
 *
 * @param databaseUrl - Local URL selected by the Infisical runner.
 * @param create - Whether to create the database when it is absent.
 * @returns A promise that settles when the application can connect.
 * @rejects When a container cannot start or the database does not exist.
 */
async function prepareDatabase(databaseUrl, create) {
  const url = new URL(databaseUrl);
  const database = parseDatabaseName(url.pathname.slice(1));
  const engine = getContainerEngine();
  await startPostgres(engine, url);
  await startProxy(engine, Number(url.port) + 1);

  if (await databaseExists(engine, database)) return;
  if (!create)
    throw new Error(
      `Local database ${database} does not exist. From the repository root, run:\n  pnpm db:migrate && pnpm db:seed && pnpm users:reconcile`,
    );
  try {
    await psql(engine, `CREATE DATABASE "${database}"`);
  } catch (error) {
    // A concurrent migrate may have created the same database after our lookup.
    if (!(await databaseExists(engine, database))) throw error;
  }
}

/**
 * Starts the Postgres container and waits until it accepts TCP connections.
 *
 * @param engine - Selected container CLI.
 * @param url - Local database URL providing the password and port.
 * @returns A promise that settles when Postgres is ready.
 * @rejects When the container cannot start or does not become ready.
 */
async function startPostgres(engine, url) {
  await startContainer(engine, postgresName, [
    "-p",
    `127.0.0.1:${url.port}:5432`,
    // The proxy shares this container's network, so its port is published here.
    "-p",
    `127.0.0.1:${Number(url.port) + 1}:80`,
    "--add-host",
    "postgres:127.0.0.1",
    "-e",
    `POSTGRES_PASSWORD=${url.password}`,
    // The proxy connects from 127.0.0.1, which the image trusts by default.
    "-e",
    "POSTGRES_INITDB_ARGS=--auth-host=scram-sha-256",
    "-v",
    `${postgresName}:/var/lib/postgresql/data`,
    postgresImage,
  ]);
  // The image's first start answers on its socket before it is ready, so use TCP.
  const ready = await retry(60, () =>
    capture(engine, ["exec", postgresName, "pg_isready", "-h", "127.0.0.1"]),
  );
  if (!ready)
    throw new Error(
      `Local Postgres is not ready. Check \`${engine} logs ${postgresName}\`.`,
    );
}

/**
 * Starts the proxy, replacing it when it outlived its Postgres container.
 *
 * @param engine - Selected container CLI.
 * @param port - Published proxy port.
 * @returns A promise that settles when the proxy accepts WebSocket connections.
 * @rejects When the proxy cannot start or does not respond.
 */
async function startProxy(engine, port) {
  const options = [
    "--network",
    `container:${postgresName}`,
    "-e",
    "ALLOW_ADDR_REGEX=^postgres:5432$",
    proxyImage,
  ];
  await startContainer(engine, proxyName, options);
  if (await retry(6, () => connectProxy(port))) return;

  // After Postgres restarts, the proxy still reports "Up" in a network that is gone.
  await capture(engine, ["rm", "-f", proxyName], 60_000);
  await startContainer(engine, proxyName, options);
  if (!(await retry(20, () => connectProxy(port))))
    throw new Error(
      `The local Postgres proxy does not respond on port ${port}. Check \`${engine} logs ${proxyName}\`.`,
    );
}

/**
 * Starts a named container, creating it on first use.
 *
 * @param engine - Selected container CLI.
 * @param name - Container name.
 * @param options - Options and image for the first start.
 * @returns A promise that settles when the engine has started the container.
 * @rejects When the container can be neither started nor created.
 */
async function startContainer(engine, name, options) {
  /**
   * Starts the existing container; a running one is left as it is.
   *
   * @returns The engine's output.
   */
  const start = () => capture(engine, ["start", name], 60_000);
  try {
    await start();
  } catch {
    try {
      await capture(
        engine,
        ["run", "-d", "--name", name, ...options],
        downloadTimeout,
      );
    } catch (runError) {
      // A concurrent app may have created the same container after our attempt.
      await start().catch((startError) => {
        throw createEngineError(
          engine,
          `${runError.message.trim()}\n${startError.message.trim()}\nIf a port is in use, stop the program that uses it.`,
        );
      });
    }
  }
}

/**
 * Opens and closes one WebSocket connection, as the Neon driver does.
 *
 * A TCP check is not enough: the engine accepts connections for a dead proxy.
 *
 * @param port - Published proxy port.
 * @returns A promise that resolves when the proxy accepts the connection.
 * @rejects When the proxy refuses the connection or does not answer in time.
 */
function connectProxy(port) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(
      `ws://127.0.0.1:${port}/v1?address=postgres:5432`,
    );
    const timeout = AbortSignal.timeout(2_000);
    timeout.addEventListener("abort", () => {
      reject(new Error("The proxy did not answer."));
      socket.close();
    });
    socket.addEventListener("error", () =>
      reject(new Error("The proxy refused the connection.")),
    );
    socket.addEventListener("open", () => {
      socket.close();
      resolve();
    });
  });
}

/**
 * Repeats a check until it passes.
 *
 * @param attempts - Maximum number of attempts, 250 ms apart.
 * @param check - Check that rejects while the service is not ready.
 * @returns Whether the check passed.
 */
async function retry(attempts, check) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      await check();
      return true;
    } catch {
      await setTimeout(250);
    }
  }
  return false;
}

/**
 * Looks up a database by name.
 *
 * @param engine - Selected container CLI.
 * @param database - Validated database name.
 * @returns Whether the database exists.
 */
async function databaseExists(engine, database) {
  const rows = await psql(
    engine,
    `SELECT 1 FROM pg_database WHERE datname = '${database}'`,
  );
  return rows.trim() === "1";
}

/**
 * Runs one SQL statement as the local superuser.
 *
 * @param engine - Selected container CLI.
 * @param sql - Statement built only from validated names.
 * @returns Unaligned, rows-only output.
 * @rejects When the statement fails.
 */
function psql(engine, sql) {
  return capture(
    engine,
    ["exec", postgresName, "psql", "-U", "postgres", "-tAc", sql],
    60_000,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [action, name] = process.argv.slice(2);
  try {
    if (action === "create" || action === "require") {
      await prepareDatabase(process.env.DATABASE_URL, action === "create");
    } else if (action === "drop") {
      const database = parseDatabaseName(name);
      const engine = getContainerEngine();
      await psql(engine, `DROP DATABASE IF EXISTS "${database}"`);
      process.stdout.write(`Local database ${database} is removed.\n`);
    } else {
      throw new Error(
        "Usage: node scripts/dev-postgres.mjs <create|require|drop> [database]",
      );
    }
  } catch (error) {
    printScriptError(error);
    process.exitCode = 1;
  }
}
