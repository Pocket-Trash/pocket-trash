/** The Infisical environment used unless a command selects another one. */
export const defaultEnvironmentSlug = "dev";

/** The Infisical path for API application secrets. */
const apiSecretPath = "/apps/api";
/** The Infisical path for local Bunny credentials. */
const bunnyLocalSecretPath = "/local/bunny";
/** The Infisical path for local Clerk credentials. */
const clerkLocalSecretPath = "/local/clerk";
/** The Infisical path for Cloudflare tooling credentials. */
const cloudflareToolsSecretPath = "/tools/cloudflare";
/** The Infisical path for Discord bot application secrets. */
const discordBotSecretPath = "/apps/discord-bot";
/** The Infisical path for scraper application secrets. */
const scraperSecretPath = "/apps/scraper";
/** The Infisical path for web application secrets. */
const webSecretPath = "/apps/web";
/** The Infisical path for GitHub workflow secrets. */
const githubSecretsPath = "tools/github/secrets";
/** The Infisical path for Axiom logger test credentials. */
const loggerAxiomTestSecretPath = "/tools/logger-axiom-test";

/** Secret-injection policy for one application command. */
export type CommandSecretConfig = {
  /** Whether server-only paths may be injected into the command. */
  allowServerSecrets: boolean;
  /** Environment variables copied under alternate names before execution. */
  envAliases?: readonly EnvironmentAlias[];
  /** The Infisical environment override for this command. */
  environmentSlug?: string;
  /** How the command uses the local development database instead of `DATABASE_URL`. */
  localDatabase?: LocalDatabaseMode;
  /** The ordered, non-empty Infisical paths injected into the command. */
  paths: readonly [string, ...string[]];
};

/**
 * Local database preparation: `create` starts Postgres and creates the database,
 * `require` starts Postgres and fails without the database, and `url` sets only
 * the connection URL.
 */
export type LocalDatabaseMode = "create" | "require" | "url";

/** A source and destination pair for an environment variable alias. */
export type EnvironmentAlias = {
  /** The existing environment variable name. */
  from: string;
  /** The destination environment variable name. */
  to: string;
};

/** Shared secret policy for scraper commands. */
const scraperCommandSecretConfig = {
  allowServerSecrets: true,
  localDatabase: "require",
  paths: [scraperSecretPath],
} as const satisfies CommandSecretConfig;

/** Shared secret policy for local API commands. */
const apiCommandSecretConfig = {
  allowServerSecrets: true,
  localDatabase: "require",
  paths: [apiSecretPath],
} as const satisfies CommandSecretConfig;

/** Maps application commands to the Infisical secret paths they require. */
export const commandSecrets = {
  api: {
    dev: apiCommandSecretConfig,
    deploy: {
      allowServerSecrets: true,
      environmentSlug: "prod",
      paths: [cloudflareToolsSecretPath],
    },
    "deploy:development": {
      allowServerSecrets: true,
      environmentSlug: "dev",
      paths: [cloudflareToolsSecretPath],
    },
    "deploy:preview": {
      allowServerSecrets: true,
      environmentSlug: "preview",
      paths: [cloudflareToolsSecretPath],
    },
    "users:reconcile": apiCommandSecretConfig,
    // One-time backfill for production bans; needs only the production Clerk key.
    "users:revoke-banned-keys": {
      allowServerSecrets: true,
      environmentSlug: "prod",
      paths: [apiSecretPath],
    },
  },
  bunny: {
    audit: {
      allowServerSecrets: true,
      paths: [bunnyLocalSecretPath],
    },
  },
  database: {
    "db:migrate": {
      allowServerSecrets: true,
      localDatabase: "create",
      paths: [webSecretPath],
    },
    "db:seed": {
      allowServerSecrets: true,
      localDatabase: "require",
      paths: [webSecretPath],
    },
    "db:studio": {
      allowServerSecrets: true,
      localDatabase: "require",
      paths: [webSecretPath],
    },
    "db:validate:personal": {
      allowServerSecrets: true,
      localDatabase: "require",
      paths: [webSecretPath],
    },
    "resources:reconcile-storage": {
      allowServerSecrets: true,
      environmentSlug: "preview",
      paths: [webSecretPath, githubSecretsPath],
    },
  },
  "discord-bot": {
    dev: {
      allowServerSecrets: true,
      paths: [discordBotSecretPath],
    },
  },
  logger: {
    "test:axiom": {
      allowServerSecrets: true,
      paths: [loggerAxiomTestSecretPath],
    },
  },
  scraper: {
    backfill: scraperCommandSecretConfig,
    "cron:run": scraperCommandSecretConfig,
    dev: scraperCommandSecretConfig,
    "process:dead-letter": scraperCommandSecretConfig,
    "process:queue": scraperCommandSecretConfig,
    scrape: scraperCommandSecretConfig,
  },
  web: {
    build: {
      allowServerSecrets: true,
      localDatabase: "url",
      paths: [webSecretPath],
    },
    dev: {
      allowServerSecrets: true,
      localDatabase: "require",
      paths: [webSecretPath],
    },
    test: {
      allowServerSecrets: true,
      localDatabase: "url",
      paths: [webSecretPath],
    },
    "test:e2e": {
      allowServerSecrets: true,
      environmentSlug: "preview",
      paths: [webSecretPath],
    },
    "test:watch": {
      allowServerSecrets: true,
      localDatabase: "url",
      paths: [webSecretPath],
    },
  },
  webhooks: {
    listen: {
      allowServerSecrets: true,
      paths: [clerkLocalSecretPath],
    },
  },
} as const satisfies Record<string, Record<string, CommandSecretConfig>>;
