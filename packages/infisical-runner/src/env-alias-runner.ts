import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { EnvironmentAlias, LocalDatabaseMode } from "./config.js";
import { applyLocalDatabaseUrl } from "./database-url-override.js";

/** Options passed from the Infisical runner to its environment helper. */
type EnvironmentRunnerOptions = {
  /** Environment variables copied under alternate names. */
  envAliases?: EnvironmentAlias[];
  /** How to prepare the local development database, when the command uses it. */
  localDatabase?: LocalDatabaseMode;
  /** Environment files searched for a local database selector. */
  selectorFilePaths?: string[];
};

/**
 * Parses current options or the legacy aliases-only array.
 *
 * @param value - Serialized helper options.
 * @returns Normalized environment runner options.
 * @throws When the value is not valid JSON.
 */
function parseOptions(value: string): EnvironmentRunnerOptions {
  const parsed = JSON.parse(value) as
    | EnvironmentAlias[]
    | EnvironmentRunnerOptions;

  if (!Array.isArray(parsed)) {
    return parsed;
  }

  return {
    envAliases: parsed,
  };
}

/**
 * Copies available source variables into absent destination variables.
 *
 * @param aliases - Environment variable mappings to apply to `process.env`.
 */
function applyAliases(aliases: readonly EnvironmentAlias[]): void {
  for (const alias of aliases) {
    if (process.env[alias.to] || !process.env[alias.from]) {
      continue;
    }

    process.env[alias.to] = process.env[alias.from];
  }
}

/**
 * Selects the local development database and starts it when the command needs it.
 *
 * @param mode - Preparation the command needs.
 * @param filePaths - Environment files searched in precedence order.
 * @returns Whether the command can run.
 * @throws When a selector file is unreadable, unparseable, or holds an invalid selector.
 */
function prepareLocalDatabase(
  mode: LocalDatabaseMode,
  filePaths: string[],
): boolean {
  const database = applyLocalDatabaseUrl(filePaths);
  process.stderr.write(`Infisical runner: using local database ${database}.\n`);
  if (mode === "url") {
    return true;
  }

  const script = fileURLToPath(
    new URL("../../../scripts/dev-postgres.mjs", import.meta.url),
  );
  const result = spawnSync(process.execPath, [script, mode], {
    stdio: "inherit",
  });
  if (result.error) {
    throw result.error;
  }
  return result.status === 0;
}

const [optionsJson, separator, command, ...commandArgs] = process.argv.slice(2);

if (!optionsJson || separator !== "--" || !command) {
  console.error(
    "Usage: tsx env-alias-runner.ts <options-json> -- <command...>",
  );
  process.exitCode = 1;
} else {
  const options = parseOptions(optionsJson);

  applyAliases(options.envAliases ?? []);

  if (
    options.localDatabase &&
    !prepareLocalDatabase(
      options.localDatabase,
      options.selectorFilePaths ?? [],
    )
  ) {
    process.exit(1);
  }

  const child = spawn(command, commandArgs, {
    cwd: process.cwd(),
    env: process.env,
    stdio: "inherit",
  });

  child.on("error", (error) => {
    throw error;
  });

  child.on("exit", (code, signal) => {
    if (typeof code === "number") {
      process.exitCode = code;
      return;
    }

    console.error(`Command exited after signal ${signal ?? "unknown"}.`);
    process.exitCode = 1;
  });
}
