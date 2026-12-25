import process from "node:process";
import {
  createAxiomTransport,
  createConsoleTransport,
  createLoggerNotificationTransport,
  loggerValues,
  normalizeConsoleTransportMode,
  normalizeLogLevel,
} from "@package/logger";
import services from "@package/services";
import { serverEnv } from "@/env/server";
import { resolveWebEnvironment } from "@/env/server.schema";

/** Active server runtime environment. */
const environment = resolveWebEnvironment(
  serverEnv.VERCEL_ENV,
  process.env.NODE_ENV,
);
/** Whether the web server is running in development mode. */
const isDevelopment = environment === "development";
/** Console transport configured from the server logger mode. */
const consoleTransport = createConsoleTransport({
  mode: normalizeConsoleTransportMode(serverEnv.LOGGER),
});

/** Server log transports with Axiom preferred and console fallback. */
const transports = [
  ...(serverEnv.AXIOM_TOKEN && serverEnv.AXIOM_DATASET
    ? [
        createAxiomTransport({
          dataset: serverEnv.AXIOM_DATASET,
          edgeDomain: serverEnv.AXIOM_EDGE_DOMAIN,
          token: serverEnv.AXIOM_TOKEN,
        }),
      ]
    : []),
  ...(isDevelopment || !(serverEnv.AXIOM_TOKEN && serverEnv.AXIOM_DATASET)
    ? [consoleTransport]
    : []),
  ...(serverEnv.LOGGER_NOTIFICATION_TOKEN && serverEnv.LOGGER_NOTIFICATION_URL
    ? [
        createLoggerNotificationTransport({
          endpoint: serverEnv.LOGGER_NOTIFICATION_URL,
          token: serverEnv.LOGGER_NOTIFICATION_TOKEN,
        }),
      ]
    : []),
];

/** Logger configuration supplied to the shared services package. */
const logger = {
  app: loggerValues.apps.web,
  deploymentId: serverEnv.LOG_DEPLOYMENT_ID ?? environment,
  deploymentTarget: serverEnv.LOG_DEPLOYMENT_TARGET ?? "web-server",
  environment,
  level: normalizeLogLevel(serverEnv.LOG_LEVEL),
  transports,
};

services.configure({
  cdn:
    serverEnv.BUNNY_CDN_BASE_URL && serverEnv.BUNNY_CDN_TOKEN_KEY
      ? {
          cdnBaseUrl: serverEnv.BUNNY_CDN_BASE_URL,
          tokenKey: serverEnv.BUNNY_CDN_TOKEN_KEY,
        }
      : undefined,
  db: {
    databaseUrl: serverEnv.DATABASE_URL,
  },
  geocoding: { userAgent: "PocketTrash/1.0 (+https://pocket-trash.app)" },
  logger,
  storage:
    serverEnv.BUNNY_STORAGE_ACCESS_KEY &&
    serverEnv.BUNNY_CDN_BASE_URL &&
    serverEnv.BUNNY_CDN_TOKEN_KEY &&
    serverEnv.BUNNY_STORAGE_ENDPOINT &&
    serverEnv.BUNNY_STORAGE_ZONE_NAME
      ? {
          accessKey: serverEnv.BUNNY_STORAGE_ACCESS_KEY,
          cdnBaseUrl: serverEnv.BUNNY_CDN_BASE_URL,
          endpoint: serverEnv.BUNNY_STORAGE_ENDPOINT,
          folderPrefix: serverEnv.BUNNY_RESOURCE_FOLDER_PREFIX,
          imageFolderPrefix: serverEnv.BUNNY_IMAGE_FOLDER_PREFIX,
          tokenKey: serverEnv.BUNNY_CDN_TOKEN_KEY,
          zoneName: serverEnv.BUNNY_STORAGE_ZONE_NAME,
        }
      : undefined,
});

/** Server-only, app-configured service registry. Browser modules must not import it. */
export { services as s };
