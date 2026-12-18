import { join } from "node:path";
import { z } from "@hono/zod-openapi";
import { describe, expect, it } from "vitest";
import { openApiJsonPath } from "./app.js";
import {
  findBodyContractErrors,
  findWebCoverageErrors,
  inputFieldPaths,
  readWebSources,
  scanWebSources,
  type WebCoverageEntry,
  type WebSource,
  webCoverage,
} from "./web-coverage.js";
import { app as workerApp } from "./worker.js";

/** Repository root, three levels above this file. */
const repositoryRoot = join(import.meta.dirname, "../../..");

/** Path items from the live OpenAPI document. */
const documentSchema = z.object({
  paths: z.record(z.string(), z.record(z.string(), z.unknown())),
});

/** An operation's ID; path-level fields such as `parameters` have none. */
const operationSchema = z.object({ operationId: z.string() });

/** Import line every valid fixture starts with. */
const startImport = `import { createServerFn } from "@tanstack/react-start";\n`;

/**
 * Builds one web library fixture file.
 *
 * @param text - File contents.
 * @param path - Repository-relative path.
 * @returns A web source.
 */
function source(text: string, path = "apps/web/src/lib/fixture.ts"): WebSource {
  return { path, text };
}

/**
 * Scans fixtures and checks them against a coverage list.
 *
 * @param sources - Web source fixtures.
 * @param coverage - Coverage list under test.
 * @returns Coverage failures.
 */
function check(
  sources: readonly WebSource[],
  coverage: Record<string, WebCoverageEntry>,
): string[] {
  return findWebCoverageErrors(
    scanWebSources(sources),
    coverage,
    new Set(["createCollection"]),
    { collections: "ENG-741" },
  );
}

describe("web coverage", () => {
  it("covers every web server function in the real source", async () => {
    const response = await workerApp.request(openApiJsonPath);
    expect(response.status).toBe(200);
    const document = documentSchema.parse(await response.json());
    const operationIds = new Set(
      Object.values(document.paths).flatMap((item) =>
        Object.values(item).flatMap(
          (value) => operationSchema.safeParse(value).data?.operationId ?? [],
        ),
      ),
    );
    const scan = scanWebSources(readWebSources(repositoryRoot));
    expect(findWebCoverageErrors(scan, webCoverage, operationIds)).toEqual([]);
    // Guards against a scanner that silently finds nothing.
    expect(scan.endpoints.length).toBeGreaterThan(150);
  });

  it("passes a covered function", () => {
    expect(
      check(
        [
          source(
            `${startImport}export const saveCollection = createServerFn({ method: "POST" }).validator((input: unknown) => input).handler(async () => null);`,
          ),
        ],
        { saveCollection: { api: ["createCollection"] } },
      ),
    ).toEqual([]);
  });

  it("rule 1: names a function with no entry, the list, and the allowed values", () => {
    expect(
      check(
        [
          source(
            `${startImport}const getThing = createServerFn().handler(async () => 1);`,
          ),
        ],
        {},
      ),
    ).toEqual([
      'Web server function getThing (apps/web/src/lib/fixture.ts) has no entry in apps/api/src/web-coverage.ts. Use { api: ["<operationId>"] }, { planned: "<group>" }, { exempt: "admin" }, or { exempt: "web-only", why: "<reason>" }. Planned groups: collections.',
    ]);
  });

  it("rule 1: requires an entry for each server route method", () => {
    const route = source(
      `import { createFileRoute } from "@tanstack/react-router";
export const Route = createFileRoute("/admin/export")({
  server: { handlers: { GET: async () => new Response(), POST: async () => new Response() } },
});`,
      "apps/web/src/routes/admin.export.ts",
    );
    expect(
      check([route], { "GET /admin/export": { planned: "collections" } }),
    ).toMatchInlineSnapshot(`
      [
        "Web server function POST /admin/export (apps/web/src/routes/admin.export.ts) has no entry in apps/api/src/web-coverage.ts. Use { api: ["<operationId>"] }, { planned: "<group>" }, { exempt: "admin" }, or { exempt: "web-only", why: "<reason>" }. Planned groups: collections.",
      ]
    `);
  });

  it("rule 1: reads quoted methods and the createHandlers form", () => {
    const quoted = source(
      `export const Route = createFileRoute("/one")({ server: { handlers: { "POST": async () => new Response() } } });`,
      "apps/web/src/routes/one.ts",
    );
    const created = source(
      `export const Route = createFileRoute("/two")({ server: { handlers: ({ createHandlers }) => createHandlers({ GET: { handler: async () => new Response() } }) } });`,
      "apps/web/src/routes/two.ts",
    );
    expect(
      check([quoted, created], {
        "POST /one": { planned: "collections" },
        "GET /two": { planned: "collections" },
      }),
    ).toEqual([]);
  });

  it.each([
    [
      "a handlers variable",
      `const handlers = { GET: async () => new Response() };
export const Route = createFileRoute("/x")({ server: { handlers } });`,
    ],
    [
      "an options variable",
      `const options = { server: { handlers: { GET: async () => new Response() } } };
export const Route = createFileRoute("/x")(options);`,
    ],
    [
      "method shorthand",
      `export const Route = createFileRoute("/x")({ server: { handlers({ createHandlers }) { return createHandlers({}); } } });`,
    ],
    [
      "a computed key",
      `export const Route = createFileRoute("/x")({ server: { ["handlers"]: { GET: async () => new Response() } } });`,
    ],
    [
      "a spread method",
      `const methods = { GET: async () => new Response() };
export const Route = createFileRoute("/x")({ server: { handlers: { ...methods } } });`,
    ],
  ])("rule 1: rejects server route handlers in %s", (_name, text) => {
    expect(
      check([source(text, "apps/web/src/routes/x.ts")], {}).join("\n"),
    ).toMatch(/apps\/web\/src\/routes\/x\.ts: (?:declare|write|name)/u);
  });

  it("rule 1: ignores handlers outside object literals and in stories", () => {
    const classMethod = source(
      `export class Registry { handlers() { return []; } }`,
    );
    const story = source(
      `export const Default = { parameters: { msw: { handlers: [] } } };`,
      "apps/web/src/components/thing.stories.tsx",
    );
    expect(check([classMethod, story], {})).toEqual([]);
  });

  it("rule 1: rejects two functions with the same name", () => {
    const text = `${startImport}export const getThing = createServerFn().handler(async () => 1);`;
    expect(
      check([source(text), source(text, "apps/web/src/lib/other.ts")], {
        getThing: { planned: "collections" },
      }),
    ).toEqual([
      "Web server function getThing is declared in both apps/web/src/lib/fixture.ts and apps/web/src/lib/other.ts. Rename one; apps/api/src/web-coverage.ts keys entries by name.",
    ]);
  });

  it("rule 2: rejects an entry for a function that no longer exists", () => {
    expect(check([], { removedThing: { planned: "collections" } })).toEqual([
      "removedThing in apps/api/src/web-coverage.ts is not a web server function or server route. Remove the entry.",
    ]);
  });

  it("rule 3: rejects an operation missing from the OpenAPI document", () => {
    expect(
      check(
        [
          source(
            `${startImport}const saveThing = createServerFn({ method: "POST" }).handler(async () => 1);`,
          ),
        ],
        { saveThing: { api: ["createThing"] } },
      ),
    ).toEqual([
      "saveThing in apps/api/src/web-coverage.ts names API operation createThing, which is not in the OpenAPI document.",
    ]);
  });

  it("rule 4: rejects an admin exemption without a permission guard", () => {
    expect(
      check(
        [
          source(
            `${startImport}const saveThing = createServerFn().handler(async () => requireActor());`,
          ),
        ],
        { saveThing: { exempt: "admin" } },
      ),
    ).toEqual([
      "saveThing in apps/api/src/web-coverage.ts is exempt as admin, but its handler never calls requirePermission.",
    ]);
  });

  it("rule 4: accepts a direct guard or a library helper that calls one", () => {
    const helper = source(
      `export async function handleExport(request: Request) { await requirePermission("audit.export"); return request; }`,
      "apps/web/src/lib/audit.ts",
    );
    const functions = source(
      `${startImport}
const direct = createServerFn().handler(async () => requirePermission("audit.read"));
const throughHelper = createServerFn().handler(async () => handleExport(new Request("https://x")));`,
    );
    expect(
      check([helper, functions], {
        direct: { exempt: "admin" },
        throughHelper: { exempt: "admin" },
      }),
    ).toEqual([]);
  });

  it("rule 4: ignores guard helpers outside the web library", () => {
    const helper = source(
      `export async function handleExport() { await requirePermission("audit.export"); }`,
      "apps/web/src/routes/helper.ts",
    );
    const functions = source(
      `${startImport}const throughHelper = createServerFn().handler(async () => handleExport());`,
    );
    expect(
      check([helper, functions], { throughHelper: { exempt: "admin" } }),
    ).toEqual([
      "throughHelper in apps/api/src/web-coverage.ts is exempt as admin, but its handler never calls requirePermission.",
    ]);
  });

  it("rule 5: rejects an unknown planned group and a web-only entry without a why", () => {
    expect(
      check(
        [
          source(
            `${startImport}
const one = createServerFn().handler(async () => 1);
const two = createServerFn().handler(async () => 2);
const three = createServerFn().handler(async () => 3);
const four = createServerFn().handler(async () => 4);`,
          ),
        ],
        {
          one: { planned: "someday" },
          two: { exempt: "web-only" },
          three: {},
          four: { api: [] },
        },
      ),
    ).toEqual([
      'four in apps/api/src/web-coverage.ts is empty. Use { api: ["<operationId>"] }, { planned: "<group>" }, { exempt: "admin" }, or { exempt: "web-only", why: "<reason>" }. Planned groups: collections.',
      'one in apps/api/src/web-coverage.ts names planned group "someday". Planned groups: collections.',
      'three in apps/api/src/web-coverage.ts is empty. Use { api: ["<operationId>"] }, { planned: "<group>" }, { exempt: "admin" }, or { exempt: "web-only", why: "<reason>" }. Planned groups: collections.',
      "two in apps/api/src/web-coverage.ts is exempt as web-only without a why.",
    ]);
  });

  it.each([
    [
      "an aliased import",
      `import { createServerFn as serverFn } from "@tanstack/react-start";
const hidden = serverFn().handler(async () => 1);`,
    ],
    [
      "a namespace import",
      `import * as start from "@tanstack/react-start";
const hidden = start.createServerFn().handler(async () => 1);`,
    ],
    [
      "a default import",
      `import start from "@tanstack/react-start";
const hidden = start.createServerFn().handler(async () => 1);`,
    ],
    ["a re-export", `export { createServerFn } from "@tanstack/react-start";`],
    [
      "a shared base",
      `${startImport}const base = createServerFn({ method: "POST" });
export const hidden = base.handler(async () => 1);`,
    ],
    [
      "a nested declaration",
      `${startImport}export function build() { return createServerFn().handler(async () => 1); }`,
    ],
  ])("rule 6: rejects %s", (_name, text) => {
    const errors = check([source(text)], {});
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.join("\n")).toMatch(
      /apps\/web\/src\/lib\/fixture\.ts(?::\d+)?: (?:use createServerFn only|import @tanstack\/react-start by name)/u,
    );
  });

  it("rule 7: every API write body accepts the shared schema's fields", () => {
    expect(findBodyContractErrors()).toEqual([]);
  });

  it("rule 7: reads nested, nullable, array, and default fields", () => {
    expect(
      inputFieldPaths(
        z.object({
          a: z.string().default(""),
          b: z.object({ c: z.number() }).nullable().optional(),
          d: z.array(z.object({ e: z.boolean() })),
        }),
      ),
    ).toEqual(["a", "b", "b.c", "d", "d[].e"]);
  });

  it("rule 7: reports fields missing from either side, except named path fields", () => {
    const shared = z.object({
      id: z.number(),
      name: z.string(),
      note: z.string(),
    });
    expect(
      findBodyContractErrors({
        editThing: {
          api: z.object({ extra: z.string(), name: z.string() }),
          elsewhere: { id: "path" },
          shared,
        },
      }),
    ).toEqual([
      expect.stringContaining("editThing accepts extra"),
      expect.stringContaining("editThing does not accept note"),
    ]);
  });

  it("rule 8: rejects a schema built inside a POST function with an api entry", () => {
    /**
     * Builds a server function fixture with the given validator.
     *
     * @param validator - Validator argument source.
     * @param method - HTTP method.
     * @returns A web source.
     */
    const write = (validator: string, method = "POST") =>
      source(
        `${startImport}import { z } from "zod";\nimport { collectionSaveSchema } from "@package/services/collection-input";\nexport const saveCollection = createServerFn({ method: "${method}" }).validator(${validator}).handler(async () => null);\n`,
      );
    const local = "(input) => z.object({ name: z.string() }).parse(input)";
    expect(
      check([write(local)], { saveCollection: { api: ["createCollection"] } }),
    ).toEqual([
      "saveCollection in apps/api/src/web-coverage.ts has an api entry but builds a schema with z. in its own body. Import the schema from @package/services so the API uses the same rules.",
    ]);
    expect(
      check([write("(input) => collectionSaveSchema.parse(input)")], {
        saveCollection: { api: ["createCollection"] },
      }),
    ).toEqual([]);
    expect(
      check([write(local, "GET")], {
        saveCollection: { api: ["createCollection"] },
      }),
    ).toEqual([]);
    expect(
      check([write(local)], { saveCollection: { planned: "collections" } }),
    ).toEqual([]);
  });

  it("rule 6: skips test files that mock createServerFn", () => {
    expect(
      check(
        [
          source(
            `vi.mock("@tanstack/react-start", () => ({ createServerFn() {} }));`,
            "apps/web/src/lib/fixture.test.ts",
          ),
        ],
        {},
      ),
    ).toEqual([]);
  });
});
