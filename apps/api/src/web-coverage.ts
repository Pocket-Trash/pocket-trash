import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import {
  catalogImageDeletionSchema,
  collectionAddObjectSchema,
  collectionCoverSchema,
  collectionDeletionSchema,
  collectionEditObjectSchema,
  collectionItemDeletionSchema,
  collectionWriteSchema,
} from "@package/services/collection-input";
import {
  feedbackSubmitSchema,
  feedbackTitleSchema,
} from "@package/services/feedback-input";
import { notificationReadSchema } from "@package/services/notification-input";
import {
  productDeletionSchema,
  productFormObjectSchema,
  productFormSchema,
  productVisibilitySchema,
} from "@package/services/product-input";
import {
  resourceMutationSchema,
  resourceVisibilitySchema,
} from "@package/services/resource-input";
import { userSettingsPatchSchema } from "@package/services/user-settings-input";
import ts from "typescript";
import { z } from "zod";
import { FeedbackSubmitBody, FeedbackTitleBody } from "./feedback-routes.js";
import { NotificationReadBody } from "./notification-routes.js";
import {
  CatalogImageReasonBody,
  ProductCreateBody,
  ProductDeletionBody,
  ProductUpdateBody,
  ProductVisibilityBody,
} from "./product-routes.js";
import {
  ResourceMutationBody,
  ResourceVisibilityBody,
} from "./resource-routes.js";
import { SettingsPatchBody } from "./settings-routes.js";
import {
  CollectionCoverBody,
  CollectionCreateBody,
  CollectionDeleteBody,
  CollectionItemCreateBody,
  CollectionItemDeleteBody,
  CollectionItemPatchBody,
  CollectionPatchBody,
} from "./user-write-routes.js";

/** Repository path of this list, named in every failure message. */
export const webCoverageListPath = "apps/api/src/web-coverage.ts";

/** Web source files the check parses. */
const sourceExtensions = /\.(?:[cm]?[jt]sx?)$/u;

/** Test and story files mock web code and never ship. */
const testFile = /\.(?:test|spec|stories)\.[^.]+$/u;

/** Package that exports `createServerFn`. */
const startModule = "@tanstack/react-start";

/** One web source file, with a repository-relative path. */
export type WebSource = {
  /** Repository-relative path. */
  path: string;
  /** File contents. */
  text: string;
};

/** A web server function or server route method found in the source. */
export type WebEndpoint = {
  /** Function name, or `METHOD /path` for a server route. */
  name: string;
  /** Repository-relative file that declares it. */
  file: string;
  /** Whether its handler calls `requirePermission` directly or through a `apps/web/src/lib` helper. */
  guarded: boolean;
  /** Whether it is a `POST` server function that uses `z.` in its own body (rule 8). */
  localSchema?: boolean;
};

/** Endpoints found in the web source, and declarations the check cannot read. */
export type WebScan = {
  /** Every server function and server route method. */
  endpoints: WebEndpoint[];
  /** Rule 6 failures: server functions or route handlers in a form the check cannot follow. */
  errors: string[];
};

/**
 * How the API covers one web endpoint. Give `api` operation IDs, a `planned`
 * group, or an exemption; `api` may also carry `planned` while part of the
 * function is still missing.
 */
export type WebCoverageEntry = {
  /** OpenAPI operation IDs that do the same work. */
  api?: readonly string[];
  /** Key of {@link plannedGroups} for work not yet in the API. */
  planned?: string;
  /** `admin` needs a permission guard; `web-only` needs `why`. */
  exempt?: "admin" | "web-only";
  /** Why a `web-only` function has no API equivalent. */
  why?: string;
};

/** Planned API work, keyed by group, with the Linear issue that tracks it. */
export const plannedGroups = {} as const satisfies Record<string, string>;

/** An API write body and the shared schema the web app validates the same input with (rule 7). */
export type BodyContract = {
  /** API request body schema. */
  api: z.ZodType;
  /** Shared input schema from `@package/services`. */
  shared: z.ZodType;
  /** Shared fields the API takes from somewhere other than the body. */
  elsewhere?: Readonly<Record<string, "path">>;
};

/** API write bodies by operation ID, with the shared schema each must match. */
export const bodyContracts: Readonly<Record<string, BodyContract>> = {
  deleteResource: {
    api: ResourceMutationBody,
    elsewhere: { resourceId: "path" },
    shared: resourceMutationSchema,
  },
  restoreResource: {
    api: ResourceMutationBody,
    elsewhere: { resourceId: "path" },
    shared: resourceMutationSchema,
  },
  setResourceVisibility: {
    api: ResourceVisibilityBody,
    elsewhere: { resourceId: "path" },
    shared: resourceVisibilitySchema,
  },
  createProduct: {
    api: ProductCreateBody,
    shared: productFormObjectSchema.omit({ productId: true }),
  },
  updateProduct: {
    api: ProductUpdateBody,
    elsewhere: { productId: "path" },
    shared: productFormSchema,
  },
  setProductVisibility: {
    api: ProductVisibilityBody,
    elsewhere: { productId: "path" },
    shared: productVisibilitySchema,
  },
  deleteProduct: {
    api: ProductDeletionBody,
    elsewhere: { productId: "path" },
    shared: productDeletionSchema,
  },
  deleteCatalogImage: {
    api: CatalogImageReasonBody,
    elsewhere: { imageId: "path", targetType: "path" },
    shared: catalogImageDeletionSchema,
  },
  restoreCatalogImage: {
    api: CatalogImageReasonBody,
    elsewhere: { imageId: "path", targetType: "path" },
    shared: catalogImageDeletionSchema,
  },
  createCollection: {
    api: CollectionCreateBody,
    shared: collectionWriteSchema,
  },
  updateCollection: { api: CollectionPatchBody, shared: collectionWriteSchema },
  deleteCollection: {
    api: CollectionDeleteBody,
    elsewhere: { collectionId: "path" },
    shared: collectionDeletionSchema,
  },
  setCollectionCover: {
    api: CollectionCoverBody,
    elsewhere: { collectionId: "path" },
    shared: collectionCoverSchema,
  },
  createCollectionItem: {
    api: CollectionItemCreateBody,
    shared: collectionAddObjectSchema,
  },
  updateCollectionItem: {
    api: CollectionItemPatchBody,
    elsewhere: { collectionItemId: "path" },
    shared: collectionEditObjectSchema,
  },
  deleteCollectionItem: {
    api: CollectionItemDeleteBody,
    elsewhere: { collectionItemId: "path" },
    shared: collectionItemDeletionSchema,
  },
  markNotificationsRead: {
    api: NotificationReadBody,
    shared: notificationReadSchema,
  },
  updateSettings: { api: SettingsPatchBody, shared: userSettingsPatchSchema },
  findSimilarFeedback: { api: FeedbackTitleBody, shared: feedbackTitleSchema },
  submitFeedback: { api: FeedbackSubmitBody, shared: feedbackSubmitSchema },
};

/**
 * Lists every property path a schema accepts as input, such as `metadata.notes[].name`.
 *
 * @param schema - Zod schema.
 * @returns Sorted property paths.
 */
export function inputFieldPaths(schema: z.ZodType): string[] {
  const root = z.toJSONSchema(schema, {
    io: "input",
    unrepresentable: "any",
  }) as JsonSchema;
  const paths = new Set<string>();
  /**
   * Collects the paths under one JSON schema node.
   *
   * @param node - JSON schema node.
   * @param prefix - Path to the node.
   * @param seen - References already followed on this branch.
   */
  const walk = (
    node: JsonSchema | undefined,
    prefix: string,
    seen: string[],
  ) => {
    if (!node) return;
    if (node.$ref) {
      if (seen.includes(node.$ref)) return;
      const name = node.$ref.split("/").at(-1) ?? "";
      walk(root.$defs?.[name], prefix, [...seen, node.$ref]);
    }
    for (const [key, child] of Object.entries(node.properties ?? {})) {
      const path = prefix ? `${prefix}.${key}` : key;
      paths.add(path);
      walk(child, path, seen);
    }
    for (const child of [
      ...(node.anyOf ?? []),
      ...(node.oneOf ?? []),
      ...(node.allOf ?? []),
    ])
      walk(child, prefix, seen);
    if (node.items) walk(node.items, `${prefix}[]`, seen);
  };
  walk(root, "", []);
  return [...paths].sort();
}

/** The parts of a JSON schema node that hold property paths. */
type JsonSchema = {
  /** Reference to a shared definition. */
  $ref?: string;
  /** Shared definitions. */
  $defs?: Record<string, JsonSchema>;
  /** Object properties. */
  properties?: Record<string, JsonSchema>;
  /** Union members. */
  anyOf?: JsonSchema[];
  /** Exclusive union members. */
  oneOf?: JsonSchema[];
  /** Intersection members. */
  allOf?: JsonSchema[];
  /** Array element schema. */
  items?: JsonSchema;
};

/**
 * Checks that each API write body accepts the same fields as its shared schema (rule 7).
 *
 * @param contracts - Body contracts by operation ID.
 * @returns Sorted failures; an empty array means every body matches.
 */
export function findBodyContractErrors(
  contracts: Readonly<Record<string, BodyContract>> = bodyContracts,
): string[] {
  const errors: string[] = [];
  for (const [operationId, contract] of Object.entries(contracts)) {
    const elsewhere = Object.keys(contract.elsewhere ?? {});
    const api = new Set(inputFieldPaths(contract.api));
    const shared = inputFieldPaths(contract.shared).filter(
      (path) =>
        !elsewhere.some(
          (field) => path === field || path.startsWith(`${field}.`),
        ),
    );
    for (const path of shared)
      if (!api.has(path))
        errors.push(
          `API operation ${operationId} does not accept ${path}, which the shared schema accepts. Add it to the API body, or list it under elsewhere in ${webCoverageListPath}.`,
        );
    const sharedPaths = new Set(shared);
    for (const path of api)
      if (!sharedPaths.has(path))
        errors.push(
          `API operation ${operationId} accepts ${path}, which the shared schema does not. Add it to the shared schema in @package/services so the web app uses the same rules.`,
        );
  }
  return errors.sort();
}

/**
 * Reads every non-test JavaScript and TypeScript file under a directory.
 *
 * @param root - Repository root.
 * @param directory - Repository-relative directory to read.
 * @returns Sources with repository-relative paths.
 */
export function readWebSources(
  root: string,
  directory = "apps/web/src",
): WebSource[] {
  return readdirSync(join(root, directory), { recursive: true })
    .map(String)
    .filter((file) => sourceExtensions.test(file) && !testFile.test(file))
    .sort()
    .map((file) => {
      const path = join(root, directory, file);
      return { path: relative(root, path), text: readFileSync(path, "utf8") };
    });
}

/**
 * Finds every web server function and server route method.
 *
 * @param sources - Web source files; test files are skipped.
 * @returns Endpoints with their permission guard, and rule 6 failures.
 */
export function scanWebSources(sources: readonly WebSource[]): WebScan {
  const files = sources
    .filter(({ path }) => !testFile.test(path))
    .map(({ path, text }) => ({
      path,
      file: ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true),
    }));
  const guards = new Set(
    files
      .filter(({ path }) => path.includes("apps/web/src/lib/"))
      .flatMap(({ file }) => findGuardHelpers(file)),
  );
  const endpoints: WebEndpoint[] = [];
  const errors: string[] = [];
  for (const { path, file } of files) {
    const allowed = new Set<ts.Node>();
    for (const statement of file.statements) {
      const found = readServerFunction(statement);
      if (!found) continue;
      allowed.add(found.callee);
      endpoints.push({
        name: found.name,
        file: path,
        guarded: found.handler.some((node) => callsGuard(node, guards)),
        localSchema: found.post && usesZod(found.body),
      });
    }
    const { routes, read } = readServerRoutes(file, path, errors);
    for (const route of routes) {
      endpoints.push({
        name: route.name,
        file: path,
        guarded: callsGuard(route.handler, guards),
      });
    }
    visit(file, (node) => {
      if (
        ts.isObjectLiteralElementLike(node) &&
        ts.isObjectLiteralExpression(node.parent) &&
        propertyName(node) === "handlers" &&
        !read.has(node)
      )
        errors.push(
          `${path}: declare server route handlers inline as createFileRoute("/path")({ server: { handlers: { METHOD: ... } } }) so ${webCoverageListPath} can see them.`,
        );
      if (isStartNamespaceImport(node))
        errors.push(
          `${path}: import ${startModule} by name, not as a namespace or default import.`,
        );
      if (
        ts.isIdentifier(node) &&
        node.text === "createServerFn" &&
        !allowed.has(node) &&
        !isPlainStartImport(node)
      ) {
        const { line } = file.getLineAndCharacterOfPosition(node.getStart());
        errors.push(
          `${path}:${line + 1}: use createServerFn only as a top-level \`const name = createServerFn(...).handler(...)\` so ${webCoverageListPath} can see it.`,
        );
      }
    });
  }
  return { endpoints, errors };
}

/**
 * Checks web endpoints against the coverage list and the live OpenAPI operations.
 *
 * @param scan - Result of {@link scanWebSources}.
 * @param coverage - Coverage entry for each endpoint name.
 * @param operationIds - Operation IDs in the live OpenAPI document.
 * @param groups - Planned groups that `planned` may name.
 * @returns Sorted failures; an empty array means every endpoint is covered.
 */
export function findWebCoverageErrors(
  scan: WebScan,
  coverage: Readonly<Record<string, WebCoverageEntry>>,
  operationIds: ReadonlySet<string>,
  groups: Readonly<Record<string, string>> = plannedGroups,
): string[] {
  const errors = new Set(scan.errors);
  const allowedValues = `Use { api: ["<operationId>"] }, { planned: "<group>" }, { exempt: "admin" }, or { exempt: "web-only", why: "<reason>" }. Planned groups: ${Object.keys(groups).join(", ")}.`;
  const byName = new Map<string, WebEndpoint>();
  for (const endpoint of scan.endpoints) {
    const other = byName.get(endpoint.name);
    if (other)
      errors.add(
        `Web server function ${endpoint.name} is declared in both ${other.file} and ${endpoint.file}. Rename one; ${webCoverageListPath} keys entries by name.`,
      );
    byName.set(endpoint.name, endpoint);
  }
  for (const [name, endpoint] of byName) {
    const entry = coverage[name];
    if (!entry) {
      errors.add(
        `Web server function ${name} (${endpoint.file}) has no entry in ${webCoverageListPath}. ${allowedValues}`,
      );
      continue;
    }
    if (!entry.api?.length && !entry.planned && !entry.exempt)
      errors.add(
        `${name} in ${webCoverageListPath} is empty. ${allowedValues}`,
      );
    for (const operationId of entry.api ?? []) {
      if (!operationIds.has(operationId))
        errors.add(
          `${name} in ${webCoverageListPath} names API operation ${operationId}, which is not in the OpenAPI document.`,
        );
    }
    if (entry.api?.length && endpoint.localSchema)
      errors.add(
        `${name} in ${webCoverageListPath} has an api entry but builds a schema with z. in its own body. Import the schema from @package/services so the API uses the same rules.`,
      );
    if (entry.exempt === "admin" && !endpoint.guarded)
      errors.add(
        `${name} in ${webCoverageListPath} is exempt as admin, but its handler never calls requirePermission.`,
      );
    if (entry.planned !== undefined && !Object.hasOwn(groups, entry.planned))
      errors.add(
        `${name} in ${webCoverageListPath} names planned group "${entry.planned}". Planned groups: ${Object.keys(groups).join(", ")}.`,
      );
    if (entry.exempt === "web-only" && !entry.why?.trim())
      errors.add(
        `${name} in ${webCoverageListPath} is exempt as web-only without a why.`,
      );
  }
  for (const name of Object.keys(coverage)) {
    if (!byName.has(name))
      errors.add(
        `${name} in ${webCoverageListPath} is not a web server function or server route. Remove the entry.`,
      );
  }
  return [...errors].sort();
}

/**
 * Reads a top-level `const name = createServerFn(...)....handler(...)`.
 *
 * @param statement - Top-level statement.
 * @returns The name, the `createServerFn` identifier, and the handler arguments, or nothing.
 */
function readServerFunction(statement: ts.Statement) {
  if (!ts.isVariableStatement(statement)) return;
  if (!(statement.declarationList.flags & ts.NodeFlags.Const)) return;
  const [declaration, ...rest] = statement.declarationList.declarations;
  if (
    !declaration ||
    rest.length > 0 ||
    !ts.isIdentifier(declaration.name) ||
    !declaration.initializer ||
    !ts.isCallExpression(declaration.initializer)
  )
    return;
  const outer = declaration.initializer;
  if (
    !ts.isPropertyAccessExpression(outer.expression) ||
    outer.expression.name.text !== "handler"
  )
    return;
  let current: ts.Expression = outer.expression.expression;
  while (
    ts.isCallExpression(current) &&
    ts.isPropertyAccessExpression(current.expression)
  )
    current = current.expression.expression;
  if (
    !ts.isCallExpression(current) ||
    !ts.isIdentifier(current.expression) ||
    current.expression.text !== "createServerFn"
  )
    return;
  const method = readProperty(current.arguments[0], "method");
  return {
    name: declaration.name.text,
    body: outer,
    callee: current.expression,
    handler: outer.arguments,
    post:
      method !== undefined &&
      ts.isStringLiteralLike(method) &&
      method.text === "POST",
  };
}

/**
 * Reports whether a node uses `z.` anywhere inside it.
 *
 * @param node - Node to search.
 * @returns Whether a `z.` member access appears.
 */
function usesZod(node: ts.Node): boolean {
  let found = false;
  visit(node, (child) => {
    if (
      ts.isPropertyAccessExpression(child) &&
      ts.isIdentifier(child.expression) &&
      child.expression.text === "z"
    )
      found = true;
  });
  return found;
}

/** One server route method and its handler. */
type ServerRoute = {
  /** `METHOD /path`. */
  name: string;
  /** Handler property to search for a permission guard. */
  handler: ts.Node;
};

/** Server route methods in one file, and the `handlers` properties read. */
type ServerRouteScan = {
  /** Every route method found. */
  routes: ServerRoute[];
  /** `handlers` properties the reader understood; any other one is an error. */
  read: Set<ts.Node>;
};

/**
 * Reads `createFileRoute("/path")({ server: { handlers: { METHOD: fn } } })`,
 * including the `handlers: ({ createHandlers }) => createHandlers({ ... })` form.
 *
 * @param file - Parsed source file.
 * @param path - Repository-relative path for failure messages.
 * @param errors - Receives a failure for each handler the check cannot read.
 * @returns Route methods, and the `handlers` properties that were read.
 */
function readServerRoutes(
  file: ts.SourceFile,
  path: string,
  errors: string[],
): ServerRouteScan {
  const routes: ServerRoute[] = [];
  const read = new Set<ts.Node>();
  visit(file, (node) => {
    if (
      !ts.isCallExpression(node) ||
      !ts.isCallExpression(node.expression) ||
      !ts.isIdentifier(node.expression.expression) ||
      node.expression.expression.text !== "createFileRoute"
    )
      return;
    const [pathArgument] = node.expression.arguments;
    const property = findProperty(
      readProperty(node.arguments[0], "server"),
      "handlers",
    );
    if (!property || !pathArgument || !ts.isStringLiteralLike(pathArgument))
      return;
    read.add(property);
    let handlers = property.initializer;
    if (
      ts.isArrowFunction(handlers) &&
      ts.isCallExpression(handlers.body) &&
      ts.isIdentifier(handlers.body.expression) &&
      handlers.body.expression.text === "createHandlers"
    )
      handlers = handlers.body.arguments[0] ?? handlers;
    if (!ts.isObjectLiteralExpression(handlers)) {
      errors.push(
        `${path}: write server route handlers as an inline object of methods so ${webCoverageListPath} can see them.`,
      );
      return;
    }
    for (const method of handlers.properties) {
      if (
        method.name &&
        (ts.isIdentifier(method.name) || ts.isStringLiteral(method.name))
      )
        routes.push({
          name: `${method.name.text} ${pathArgument.text}`,
          handler: method,
        });
      else
        errors.push(
          `${path}: name each server route method directly in handlers so ${webCoverageListPath} can see it.`,
        );
    }
  });
  return { routes, read };
}

/**
 * Finds one property assignment in an object literal.
 *
 * @param node - Candidate object literal.
 * @param name - Property name.
 * @returns The property assignment, or nothing.
 */
function findProperty(node: ts.Node | undefined, name: string) {
  if (!node || !ts.isObjectLiteralExpression(node)) return;
  return node.properties
    .filter(ts.isPropertyAssignment)
    .find(
      (property) =>
        ts.isIdentifier(property.name) && property.name.text === name,
    );
}

/**
 * Reads an object literal member's key, written plainly, quoted, or as a
 * computed string.
 *
 * @param node - Object literal member.
 * @returns The key, or nothing for spreads and other computed keys.
 */
function propertyName(node: ts.ObjectLiteralElementLike): string | undefined {
  let name: ts.Node | undefined = node.name;
  if (name && ts.isComputedPropertyName(name)) name = name.expression;
  if (name && (ts.isIdentifier(name) || ts.isStringLiteralLike(name)))
    return name.text;
}

/**
 * Reads one property's value from an object literal.
 *
 * @param node - Candidate object literal.
 * @param name - Property name.
 * @returns The property's value, or nothing.
 */
function readProperty(node: ts.Node | undefined, name: string) {
  return findProperty(node, name)?.initializer;
}

/**
 * Names top-level functions in a file whose body calls `requirePermission`.
 *
 * @param file - Parsed `apps/web/src/lib` file.
 * @returns Function names that count as a permission guard.
 */
function findGuardHelpers(file: ts.SourceFile): string[] {
  const names: string[] = [];
  for (const statement of file.statements) {
    if (
      ts.isFunctionDeclaration(statement) &&
      statement.name &&
      statement.name.text !== "requirePermission" &&
      callsGuard(statement, new Set())
    )
      names.push(statement.name.text);
  }
  return names;
}

/**
 * Reports whether a node calls `requirePermission` or a guard helper.
 *
 * @param node - Handler or function to search.
 * @param guards - Names of guard helpers.
 * @returns Whether a guard call appears anywhere inside it.
 */
function callsGuard(node: ts.Node, guards: ReadonlySet<string>): boolean {
  let found = false;
  visit(node, (child) => {
    if (
      ts.isCallExpression(child) &&
      ts.isIdentifier(child.expression) &&
      (child.expression.text === "requirePermission" ||
        guards.has(child.expression.text))
    )
      found = true;
  });
  return found;
}

/**
 * Reports whether an identifier is the unaliased `createServerFn` import.
 *
 * @param node - `createServerFn` identifier.
 * @returns Whether it is `import { createServerFn } from "@tanstack/react-start"`.
 */
function isPlainStartImport(node: ts.Identifier): boolean {
  const specifier = node.parent;
  if (!ts.isImportSpecifier(specifier) || specifier.propertyName) return false;
  const declaration = specifier.parent.parent.parent;
  return (
    ts.isImportDeclaration(declaration) &&
    ts.isStringLiteral(declaration.moduleSpecifier) &&
    declaration.moduleSpecifier.text === startModule
  );
}

/**
 * Reports a namespace or default import of `@tanstack/react-start`.
 *
 * @param node - Any node.
 * @returns Whether it imports the module in a form that hides `createServerFn`.
 */
function isStartNamespaceImport(node: ts.Node): boolean {
  return (
    ts.isImportDeclaration(node) &&
    ts.isStringLiteral(node.moduleSpecifier) &&
    node.moduleSpecifier.text === startModule &&
    !!node.importClause &&
    (!!node.importClause.name ||
      (!!node.importClause.namedBindings &&
        ts.isNamespaceImport(node.importClause.namedBindings)))
  );
}

/**
 * Calls a function for a node and every node below it.
 *
 * @param node - Root node.
 * @param callback - Called once per node, parents first.
 */
function visit(node: ts.Node, callback: (node: ts.Node) => void): void {
  callback(node);
  ts.forEachChild(node, (child) => visit(child, callback));
}

/**
 * How the API covers every web server function and server route method.
 * Add an entry for each new one; `pnpm lint:openapi` fails until you do.
 */
export const webCoverage: Readonly<Record<string, WebCoverageEntry>> = {
  // lib/account-erasure.ts
  requestSelfErasure: {
    exempt: "web-only",
    why: "Account deletion needs Clerk strict reverification, which only the web sign-in flow can do.",
  },
  getSelfErasureStatus: {
    exempt: "web-only",
    why: "Status of a deletion request made through the web app.",
  },
  getSelfErasureStatusSnapshot: {
    exempt: "web-only",
    why: "Status of a deletion request made through the web app.",
  },
  canEraseAccounts: {
    exempt: "web-only",
    why: "Permission check that shows or hides admin links.",
  },
  findErasureTarget: { exempt: "admin" },
  requestAdminErasure: { exempt: "admin" },
  getAdminErasureStatus: { exempt: "admin" },
  retryAdminErasure: { exempt: "admin" },
  // lib/admin-notifications.ts
  canSendNotifications: {
    exempt: "web-only",
    why: "Permission check that shows or hides the admin send page.",
  },
  sendStaffNotification: { exempt: "admin" },
  // lib/audit.ts
  canReadAudit: {
    exempt: "web-only",
    why: "Permission check that shows or hides admin links.",
  },
  listAdminAuditEvents: { exempt: "admin" },
  getAuditDeliveryFailures: { exempt: "admin" },
  getAdminAuditExport: { exempt: "admin" },
  // lib/auth.ts
  getAuthState: { exempt: "web-only", why: "Reads the browser session." },
  // lib/authorization.ts
  hasAdminAccess: {
    exempt: "web-only",
    why: "Permission check that shows or hides admin links.",
  },
  // lib/catalog-api.ts
  isCatalogAdmin: {
    exempt: "web-only",
    why: "Permission check that shows or hides admin links.",
  },
  canManageMaterials: {
    exempt: "web-only",
    why: "Permission check that shows or hides admin links.",
  },
  canManageProductConfiguration: {
    exempt: "web-only",
    why: "Permission check that shows or hides admin links.",
  },
  getCatalogOptions: { api: ["getCatalogOptions", "searchProducts"] },
  listSliderMagnetPresets: { exempt: "admin" },
  createSliderMagnetPreset: { exempt: "admin" },
  updateSliderMagnetPreset: { exempt: "admin" },
  deleteSliderMagnetPreset: { exempt: "admin" },
  listCatalogTerminologyAliases: { api: ["getCatalogOptions"] },
  listCatalogProductTypes: { api: ["getCatalogOptions"] },
  listPublicProductTypeTrends: { api: ["getPublicTrends"] },
  getPublicCollectionItemTrends: { api: ["getPublicTrends"] },
  getPublicCollectionStatusTrends: { api: ["getPublicTrends"] },
  getPublicCollectionStatusItems: { api: ["getPublicTrends"] },
  getPublicSpinnerTrends: { api: ["getPublicTrends"] },
  getPublicSliderTrends: { api: ["getPublicTrends"] },
  getPublicPenRefillTrends: { api: ["getPublicTrends"] },
  getPublicActivityTrends: { api: ["getPublicActivityTrends"] },
  getPublicCollectionLifecycleTrends: { api: ["getPublicLifecycleTrends"] },
  getUserActivityTrends: { api: ["getMyTrends"] },
  getUserCollectionHistoryTrends: { api: ["getMyTrends"] },
  getPublicCollectionMakerProductTrends: { api: ["getPublicTrends"] },
  getPublicCatalogMaterialTrends: { api: ["getPublicTrends"] },
  getPublicCollectionMaterialTrends: { api: ["getPublicTrends"] },
  getPublicPartAccessoryTrends: { api: ["getPublicTrends"] },
  listTrendsProductTypeConfigurations: { exempt: "admin" },
  setProductTypeTrendsInclusion: { exempt: "admin" },
  setProductTypePartOrAccessory: { exempt: "admin" },
  listCatalogProducts: { api: ["listProductsOfType", "searchProducts"] },
  getCatalogProduct: { api: ["getProduct"] },
  getCatalogProductDetail: {
    api: ["getProduct", "listProductCollectionItems"],
  },
  createCatalogMaker: { exempt: "admin" },
  canManageMakers: {
    exempt: "web-only",
    why: "Permission check that shows or hides admin links.",
  },
  listAdminMakers: { exempt: "admin" },
  listPublicMakerPins: { api: ["listPublicMakerPins"] },
  listPublicMakers: { api: ["listPublicMakers"] },
  getPublicMakerDetail: { api: ["getPublicMaker"] },
  getAdminMaker: { exempt: "admin" },
  saveAdminMaker: { exempt: "admin" },
  createCatalogMaterial: { exempt: "admin" },
  listAdminMaterials: { exempt: "admin" },
  listPublicMaterials: { api: ["listPublicMaterials"] },
  getPublicMaterial: { api: ["getPublicMaterial"] },
  getAdminMaterial: { exempt: "admin" },
  saveAdminMaterial: { exempt: "admin" },
  saveAdminMaterialSpecific: { exempt: "admin" },
  moveAdminMaterialImage: { exempt: "admin" },
  reorderAdminMaterialImages: { exempt: "admin" },
  createCatalogTerminologyAlias: { exempt: "admin" },
  createCatalogFinish: { exempt: "admin" },
  createCatalogPattern: { exempt: "admin" },
  createCatalogColor: { exempt: "admin" },
  saveCatalogProduct: { api: ["createProduct", "updateProduct"] },
  authorCatalogPensData: { exempt: "admin" },
  addCollectionProduct: { api: ["createCollectionItem"] },
  getPublicCollectionOwners: { api: ["listCollectors"] },
  getPublicCollectionOwner: { api: ["getCollector"] },
  getPublishedUserTrends: { api: ["getPublishedUserTrends"] },
  getPublicCollectionItem: { api: ["getPublicCollectionItem"] },
  getUserCollectionStatusItems: { api: ["listCollectionItemStatuses"] },
  getUserCollection: { api: ["listCollectionItems"] },
  getUserCollections: { api: ["listCollections"] },
  getCollectionAddContext: {
    api: ["listCollections", "listCollectionItems"],
  },
  getUserCollectionById: { api: ["getCollection", "listCollectionItems"] },
  getCollectionDeletionContext: { api: ["getCollectionDeletionContext"] },
  deleteUserCollection: { api: ["deleteCollection"] },
  deleteCollectionItem: { api: ["deleteCollectionItem"] },
  getPublicCollection: { api: ["getPublicCollection"] },
  selectCollectionCover: { api: ["setCollectionCover"] },
  saveCollection: { api: ["createCollection", "updateCollection"] },
  getUserCollectionSummary: { api: ["getCollection"] },
  getCollectionEditData: {
    api: [
      "getCollectionItem",
      "listCollectionItems",
      "listCollections",
      "getProduct",
      "searchProducts",
    ],
  },
  updateCollectionItem: { api: ["updateCollectionItem"] },
  softDeleteCatalogImage: { api: ["deleteCatalogImage"] },
  restoreCatalogImage: { api: ["restoreCatalogImage"] },
  listCatalogImageTrash: { api: ["listCatalogImageTrash"] },
  setProductVisibility: { api: ["setProductVisibility"] },
  decideCatalogProductApproval: { exempt: "admin" },
  deleteCatalogProduct: { api: ["deleteProduct"] },
  decideCollectionItemApproval: { exempt: "admin" },
  setCollectionVisibility: { api: ["updateCollection"] },
  setCollectionItemVisibility: { api: ["updateCollectionItem"] },
  // lib/feature-flags.ts
  canManageFeatureFlags: {
    exempt: "web-only",
    why: "Permission check that shows or hides admin links.",
  },
  isMakerMapEnabled: {
    exempt: "web-only",
    why: "Flag check that shows or hides the web maker map page; the API reads no flags.",
  },
  listAdminFeatureFlags: { exempt: "admin" },
  loadAdminFeatureFlagSettings: { exempt: "admin" },
  loadUserBetaFeatureFlagSettings: {
    exempt: "web-only",
    why: "Beta flags turn web app features on or off; the API reads no flags.",
  },
  createAdminFeatureFlag: { exempt: "admin" },
  updateAdminFeatureFlag: { exempt: "admin" },
  archiveAdminFeatureFlag: { exempt: "admin" },
  searchFeatureFlagUsers: { exempt: "admin" },
  listAdminTargetingForUser: { exempt: "admin" },
  setAdminFeatureFlagForUser: { exempt: "admin" },
  listUserBetaFeatureFlags: {
    exempt: "web-only",
    why: "Beta flags turn web app features on or off; the API reads no flags.",
  },
  setUserBetaFeatureFlag: {
    exempt: "web-only",
    why: "Beta flags turn web app features on or off; the API reads no flags.",
  },
  // lib/feedback.ts
  canManageFeedback: {
    exempt: "web-only",
    why: "Permission check that shows or hides admin links.",
  },
  submitFeedback: { api: ["submitFeedback"] },
  findDuplicateFeedback: { api: ["findSimilarFeedback"] },
  hasMyFeedback: {
    exempt: "web-only",
    why: "Shows or hides the web app's My feedback tab; GET /feedback/mine lists the same feedback.",
  },
  listActiveFeedback: { api: ["listActiveFeedback"] },
  listCompletedFeedback: { api: ["listCompletedFeedback"] },
  listMyFeedback: { api: ["listMyFeedback"] },
  listPendingFeedback: { exempt: "admin" },
  listAdminActiveFeedback: { exempt: "admin" },
  listAdminAllActiveFeedback: { exempt: "admin" },
  listArchivedFeedback: { exempt: "admin" },
  listFeedbackArchiveStatuses: { exempt: "admin" },
  listFeedbackMergeTargets: { exempt: "admin" },
  listFeedbackNotifications: { exempt: "admin" },
  loadActiveFeedbackSnapshot: { api: ["listActiveFeedback"] },
  loadCompletedFeedbackSnapshot: { api: ["listCompletedFeedback"] },
  loadMyFeedbackSnapshot: { api: ["listMyFeedback"] },
  loadFeedbackNotificationsSnapshot: { exempt: "admin" },
  loadAdminFeedbackSnapshot: { exempt: "admin" },
  markFeedbackNotificationRead: { exempt: "admin" },
  updateAdminFeedback: { exempt: "admin" },
  mergePendingFeedback: { exempt: "admin" },
  approveFeedback: { exempt: "admin" },
  denyFeedback: { exempt: "admin" },
  getLinearPlanOptions: { exempt: "admin" },
  planFeedback: { exempt: "admin" },
  syncFeedbackStatus: { exempt: "admin" },
  toggleFeedbackVote: { api: ["toggleFeedbackVote"] },
  // lib/notifications.ts
  claimNotificationToasts: {
    exempt: "web-only",
    why: "Claims new notifications for the web app's toast; API clients read the list and unread count.",
  },
  getUnreadNotificationCount: { api: ["getUnreadNotificationCount"] },
  loadNotificationsPage: { api: ["listNotifications"] },
  markNotificationsRead: { api: ["markNotificationsRead"] },
  // lib/resources.ts
  canManageResources: {
    exempt: "web-only",
    why: "Permission check that shows or hides admin links.",
  },
  createResource: { api: ["createResource"] },
  getResourceDetail: { api: ["getResource"] },
  getEditableResourceDetail: { api: ["getResource"] },
  getOwnedResourceDetail: { api: ["getResource"] },
  listResourceCategories: { api: ["listResourceCategories"] },
  listResourceDirectory: { api: ["listResources"] },
  listOwnedResources: { api: ["listMyResources"] },
  listOwnerResourceTrash: { api: ["listMyResourceTrash"] },
  listAdminResourceTrash: { exempt: "admin" },
  listResourceNotifications: { exempt: "admin" },
  markResourceNotificationRead: { exempt: "admin" },
  markResourcePrivate: { exempt: "admin" },
  setResourceVisibility: { api: ["setResourceVisibility"] },
  softDeleteResource: { api: ["deleteResource"] },
  permanentlyDeleteResource: { exempt: "admin" },
  restoreResource: { api: ["restoreResource"] },
  updateResource: { api: ["updateResource"] },
  uploadResourceVersion: { api: ["uploadResourceVersion"] },
  downloadResourceFile: { api: ["downloadResourceFile"] },
  downloadResourceVersion: { api: ["downloadResourceVersion"] },
  // lib/search.ts
  searchPublic: { api: ["searchPublic"] },
  // lib/user-bans.ts
  canManageUsers: {
    exempt: "web-only",
    why: "Permission check that shows or hides admin links.",
  },
  searchAdminUsers: { exempt: "admin" },
  getAdminUserAccess: { exempt: "admin" },
  setAdminUserBanState: { exempt: "admin" },
  // lib/user-profiles.ts
  getPublicUserProfile: { api: ["getPublicUserProfile"] },
  // lib/user-settings.ts
  getCurrentUserSettingsState: { api: ["getSettings"] },
  patchCurrentUserSettings: { api: ["updateSettings"] },
  // routes/admin.audit.export.ts
  "POST /admin/audit/export": { exempt: "admin" },
};
