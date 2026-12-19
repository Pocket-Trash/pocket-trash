import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

import {
  allMutationE2eSpecs,
  classifyChanges,
  mutationE2eSpecs,
  validationDomains,
} from "./classify-changes.mjs";

/** Parsed CI workflow under test. */
const ciWorkflow = parse(
  readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8"),
);

/** Parsed Deploy workflow under test. */
const deployWorkflow = parse(
  readFileSync(
    new URL("../.github/workflows/deploy.yml", import.meta.url),
    "utf8",
  ),
);

/**
 * Builds a complete expected domain result.
 *
 * @param {string[]} enabled - Domains expected to be relevant.
 * @returns {Record<string, boolean>} Complete expected domain result.
 */
function expectedDomains(...enabled) {
  return Object.fromEntries(
    validationDomains.map((domain) => [domain, enabled.includes(domain)]),
  );
}

/**
 * Builds a complete expected classification response.
 *
 * @param {string[]} enabled - Domains expected to be relevant.
 * @param {object} [details] - Expected classification metadata.
 * @param {"diff-failed" | "malformed-input" | null} [details.error] - Failure type.
 * @param {string[]} [details.mutationSpecs] - Selected mutation Playwright specs.
 * @param {string[]} [details.noCodePaths] - Intentionally non-code paths.
 * @param {string[]} [details.unknownPaths] - Unclassified paths.
 * @returns {{domains: Record<string, boolean>, error: "diff-failed" | "malformed-input" | null, mutationSpecs: string[], noCodePaths: string[], unknownPaths: string[]}} Expected response.
 */
function expected(
  enabled,
  {
    error = null,
    mutationSpecs = enabled.includes("mutation_e2e") ? allMutationE2eSpecs : [],
    noCodePaths = [],
    unknownPaths = [],
  } = {},
) {
  return {
    domains: expectedDomains(...enabled),
    error,
    mutationSpecs,
    noCodePaths,
    unknownPaths,
  };
}

test("icon inventory and validator changes select web and browser validation", () => {
  for (const path of [
    "docs/fontawesome-icons.txt",
    "scripts/check-fontawesome-icons.mjs",
    "scripts/check-fontawesome-icons.test.mjs",
  ])
    assert.deepEqual(
      classifyChanges([path]),
      expected(["web", "storybook", "preview", "safe_e2e", "validation"]),
    );
});

test("shared local Redis tooling validates both consumers", () => {
  for (const path of [
    "scripts/container-engine.mjs",
    "scripts/container-engine.test.mjs",
    "scripts/dev-redis.mjs",
    "scripts/dev-redis.test.mjs",
  ]) {
    assert.deepEqual(
      classifyChanges([path]),
      expected(["discord_bot", "scraper", "validation"]),
    );
  }
});

test("PR visuals follow the promoted release channel with unchanged OIDC and authorization", () => {
  const workflow = parse(
    readFileSync(
      new URL("../.github/workflows/pr-visuals.yml", import.meta.url),
      "utf8",
    ),
  );
  assert.deepEqual(workflow.on, {
    pull_request_target: { types: ["opened", "ready_for_review"] },
    issue_comment: { types: ["created", "edited"] },
  });
  assert.deepEqual(workflow.permissions, {
    actions: "read",
    contents: "read",
    "pull-requests": "read",
    "id-token": "write",
  });
  assert.deepEqual(Object.keys(workflow.jobs), ["visuals"]);
  assert.deepEqual(workflow.jobs.visuals, {
    if: "vars.PR_VISUALS_ENABLED == 'true' && github.repository == 'Pocket-Trash/pocket-trash'",
    uses: "Pocket-Trash/pr-review-tool/.github/workflows/review.yml@current-release",
    with: {
      task: "visuals",
      "config-path": ".github/pr-visuals.json",
      "app-id": "5371542",
      "app-slug": "pocket-trash-pr-review",
      // A separate project, so the identity CI uses cannot read review secrets.
      "infisical-project-id": "b76f9e1a-177b-4503-be08-127c621d392a",
      "infisical-environment": "prod",
      "infisical-path": "/",
    },
    secrets: {
      INFISICAL_GITHUB_IDENTITY_ID:
        "${{ secrets.INFISICAL_REVIEW_IDENTITY_ID }}",
      INFISICAL_DOMAIN: "${{ secrets.INFISICAL_DOMAIN }}",
      INFISICAL_OIDC_AUDIENCE: "${{ secrets.INFISICAL_OIDC_AUDIENCE }}",
    },
  });
});

test("trusted PR visual configuration keeps the approved route and source limits", () => {
  const config = JSON.parse(
    readFileSync(
      new URL("../.github/pr-visuals.json", import.meta.url),
      "utf8",
    ),
  );
  assert.deepEqual(Object.keys(config).sort(), [
    "generatedFiles",
    "limits",
    "model",
    "prompt",
    "provider",
    "skills",
    "task",
    "visualPhase",
  ]);
  assert.equal(config.task, "visuals");
  assert.equal(config.visualPhase, 1);
  assert.equal(config.provider, "openrouter");
  assert.equal(config.model, "anthropic/claude-sonnet-5.5");
  assert.deepEqual(config.skills, ["i-have-adhd", "stop-slop"]);
  assert.match(config.prompt, /frozen source facts/);
  assert.match(config.prompt, /Do not review code correctness/);
  assert.deepEqual(config.generatedFiles, [
    "pnpm-lock.yaml",
    "**/drizzle/meta/**",
    "**/drizzle/**/snapshot.json",
    "**/generated/**",
  ]);
  assert.deepEqual(config.limits, {
    maxFiles: 100,
    maxBytes: 2097152,
    maxChangedLines: 20000,
    maxFileBytes: 1048576,
  });
});

test("PR code reviews call the promoted release behind their own switch", () => {
  /**
   * Parses one workflow file.
   * @param {string} name - File name under `.github/workflows`.
   * @returns {any} Parsed workflow.
   */
  const read = (name) =>
    parse(
      readFileSync(
        new URL(`../.github/workflows/${name}`, import.meta.url),
        "utf8",
      ),
    );
  const workflow = read("pr-review.yml");
  const visuals = read("pr-visuals.yml").jobs.visuals;
  assert.deepEqual(workflow.on, {
    pull_request_target: {
      types: ["opened", "synchronize", "ready_for_review"],
    },
    issue_comment: { types: ["created"] },
  });
  assert.deepEqual(workflow.permissions, read("pr-visuals.yml").permissions);
  assert.deepEqual(Object.keys(workflow.jobs), ["review"]);
  assert.deepEqual(workflow.jobs.review, {
    if: "vars.PR_REVIEW_ENABLED == 'true' && github.repository == 'Pocket-Trash/pocket-trash'",
    uses: visuals.uses,
    with: {
      ...visuals.with,
      task: "review",
      "config-path": ".github/pr-review.json",
      "trusted-bots": "dependabot[bot] pocket-trash-changesets[bot]",
    },
    secrets: visuals.secrets,
  });
});

test("trusted PR review configuration keeps the trial's model and repository rules", () => {
  const config = JSON.parse(
    readFileSync(new URL("../.github/pr-review.json", import.meta.url), "utf8"),
  );
  assert.equal(config.task, "review");
  assert.equal(config.provider, "claude");
  // The model Trial 1 (ENG-765) measured and the owner approved.
  assert.equal(config.model, "claude-opus-5-5");
  assert.deepEqual(config.skills, []);
  for (const rule of config.rules)
    assert.ok(
      existsSync(new URL(`../${rule}`, import.meta.url)),
      `missing rule file ${rule}`,
    );
  assert.deepEqual(Object.keys(config).sort(), [
    "generatedFiles",
    "limits",
    "model",
    "prompt",
    "provider",
    "rules",
    "skills",
    "task",
  ]);
  // The reviewer trusts only listed rules, so every coding standard is listed.
  const references = readdirSync(
    new URL("../docs/coding-standards-references/", import.meta.url),
  ).map((name) => `docs/coding-standards-references/${name}`);
  assert.deepEqual(config.rules, [
    "AGENTS.md",
    "docs/coding-standards.md",
    ...references.sort(),
  ]);
  // The reviewer reads at most 64 KiB of rules.
  const ruleBytes = config.rules.reduce(
    (total, rule) =>
      total + readFileSync(new URL(`../${rule}`, import.meta.url)).length,
    0,
  );
  assert.ok(ruleBytes <= 65536, `rules use ${ruleBytes} bytes`);
});

test("the manual credential check reads one masked secret per isolated job without running analysis", () => {
  const workflow = parse(
    readFileSync(
      new URL(
        "../.github/workflows/pr-visuals-credentials.yml",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  const caller = parse(
    readFileSync(
      new URL("../.github/workflows/pr-visuals.yml", import.meta.url),
      "utf8",
    ),
  ).jobs.visuals;
  assert.deepEqual(workflow.on, { workflow_dispatch: null });
  assert.deepEqual(workflow.permissions, {
    contents: "read",
    "id-token": "write",
  });
  assert.deepEqual(Object.keys(workflow.jobs), ["credential"]);
  const job = workflow.jobs.credential;
  assert.equal(
    job.if,
    "github.repository == 'Pocket-Trash/pocket-trash' && github.ref == 'refs/heads/main'",
  );
  assert.equal(job["timeout-minutes"], 3);
  assert.deepEqual(job.strategy, {
    "fail-fast": false,
    matrix: {
      include: [
        { credential: "analysis", provider: "openrouter" },
        { credential: "analysis", provider: "claude" },
        { credential: "publication", provider: "openrouter" },
      ],
    },
  });
  assert.equal(job.steps.length, 3);
  assert.deepEqual(job.steps[0], {
    uses: "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1",
    with: {
      repository: "Pocket-Trash/pr-review-tool",
      ref: caller.uses.split("@")[1],
      path: "reviewer",
      "persist-credentials": false,
    },
  });
  assert.deepEqual(job.steps[1], {
    uses: "actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce",
    with: { "node-version": "24.21.0" },
  });
  assert.equal(
    job.steps[2].run,
    'node reviewer/src/infisical.mjs "$CREDENTIAL_KIND"',
  );
  assert.deepEqual(job.steps[2].env, {
    CREDENTIAL_KIND: "${{ matrix.credential }}",
    REVIEW_PROVIDER: "${{ matrix.provider }}",
    INFISICAL_GITHUB_IDENTITY_ID: caller.secrets.INFISICAL_GITHUB_IDENTITY_ID,
    INFISICAL_DOMAIN: caller.secrets.INFISICAL_DOMAIN,
    INFISICAL_OIDC_AUDIENCE: caller.secrets.INFISICAL_OIDC_AUDIENCE,
    INFISICAL_PROJECT_ID: caller.with["infisical-project-id"],
    INFISICAL_ENVIRONMENT: caller.with["infisical-environment"],
    INFISICAL_SECRET_PATH: caller.with["infisical-path"],
  });
});

test("PR visuals wiring validates without deploying or selecting application domains", () => {
  for (const path of [
    ".github/workflows/pr-visuals.yml",
    ".github/workflows/pr-visuals-credentials.yml",
    ".github/pr-visuals.json",
    ".github/workflows/pr-review.yml",
    ".github/pr-review.json",
  ])
    assert.deepEqual(classifyChanges([path]), expected(["validation"]));
});

test("classifies representative application paths", () => {
  for (const [path, enabled, details] of [
    [
      "apps/api/src/index.ts",
      ["api", "preview", "safe_e2e", "mutation_e2e", "validation"],
    ],
    [
      "apps/realtime/src/worker.ts",
      ["api", "preview", "safe_e2e", "mutation_e2e", "validation"],
    ],
    ["apps/discord-bot/src/index.ts", ["discord_bot", "validation"]],
    ["apps/scraper/src/index.ts", ["scraper", "preview", "validation"]],
    [
      "apps/web/src/components/product-card.tsx",
      ["web", "storybook", "preview", "safe_e2e", "validation"],
    ],
    [
      "apps/web/e2e/collection-covers.spec.ts",
      ["web", "preview", "safe_e2e", "mutation_e2e", "validation"],
      { mutationSpecs: mutationE2eSpecs.collections },
    ],
    [
      "apps/web/e2e/local/maker-pagination.spec.ts",
      ["web", "safe_e2e", "validation"],
    ],
    [
      "apps/web/e2e/public.spec.ts",
      ["web", "preview", "safe_e2e", "validation"],
    ],
  ]) {
    assert.deepEqual(classifyChanges([path]), expected(enabled, details), path);
  }
});

test("selects the union of mutation specs for explicit changed domains", () => {
  const paths = [
    "apps/web/src/components/theme-toggle.tsx",
    "apps/web/src/pages/maker-detail-page.tsx",
  ];
  const mutationSpecs = [
    ...mutationE2eSpecs.makers,
    ...mutationE2eSpecs.settings,
  ];

  assert.deepEqual(
    classifyChanges(paths),
    expected(
      ["web", "storybook", "preview", "safe_e2e", "mutation_e2e", "validation"],
      { mutationSpecs },
    ),
  );
});

test("account, search, editor, and administration PR file sets retain required suites", () => {
  const files = {
    438: [
      ".changeset/better-spiders-brake.md",
      "apps/web/.storybook/preview.ts",
      "apps/web/.storybook/story-fixtures.tsx",
      "apps/web/src/components/app-shell.tsx",
      "apps/web/src/hooks/use-pen-settings.test.tsx",
      "apps/web/src/hooks/use-pen-settings.ts",
      "apps/web/src/lib/locale-api.ts",
      "apps/web/src/lib/user-settings-store.ts",
      "apps/web/src/pages/user-settings-page.stories.tsx",
      "apps/web/src/providers/app-providers.tsx",
      "apps/web/src/providers/locale-provider.test.tsx",
      "apps/web/src/providers/locale-provider.tsx",
      "apps/web/src/providers/theme-provider.tsx",
      "apps/web/src/providers/user-settings-provider.test.tsx",
      "apps/web/src/providers/user-settings-provider.tsx",
    ],
    441: [
      ".changeset/route-queries-stay.md",
      "apps/web/src/components/catalog-filter-bar.stories.tsx",
      "apps/web/src/components/catalog-filter-bar.test.tsx",
      "apps/web/src/components/catalog-filter-bar.tsx",
      "apps/web/src/components/directory-search.test.tsx",
      "apps/web/src/components/directory-search.tsx",
      "apps/web/src/hooks/use-directory-search.test.tsx",
      "apps/web/src/hooks/use-directory-search.ts",
      "apps/web/src/hooks/use-search-draft.ts",
      "apps/web/src/lib/directory-search-loader.test.ts",
      "apps/web/src/lib/directory-search.ts",
      "apps/web/src/lib/search-navigation.test.ts",
      "apps/web/src/lib/search-navigation.ts",
      "apps/web/src/lib/use-catalog-filters.test.tsx",
      "apps/web/src/lib/use-catalog-filters.ts",
      "apps/web/src/pages/catalog-pages.test.tsx",
      "apps/web/src/pages/catalog-pages.tsx",
      "apps/web/src/pages/makers-directory-page.tsx",
      "apps/web/src/pages/material-pages.tsx",
      "apps/web/src/pages/resources-page.tsx",
      "apps/web/src/pages/search-page.stories.tsx",
      "apps/web/src/pages/search-page.test.tsx",
      "apps/web/src/pages/search-page.tsx",
      "apps/web/src/routes/collections.index.tsx",
      "apps/web/src/routes/collections_.$userId.$collectionId.tsx",
      "apps/web/src/routes/makers.index.tsx",
      "apps/web/src/routes/materials.index.tsx",
      "apps/web/src/routes/products.index.tsx",
      "apps/web/src/routes/resources.index.tsx",
      "apps/web/src/routes/search-navigation.test.tsx",
      "apps/web/src/routes/search.tsx",
      "apps/web/src/routes/user.collections.tsx",
      "apps/web/src/routes/user.collections_.$collectionId.tsx",
    ],
    442: [
      ".changeset/steady-markdown-lifetimes.md",
      "apps/web/src/components/markdown-editor-lifecycle.test.tsx",
      "apps/web/src/components/markdown-editor-state.ts",
      "apps/web/src/components/markdown-editor.stories.tsx",
      "apps/web/src/components/markdown-editor.test.tsx",
      "apps/web/src/components/markdown-editor.tsx",
      "apps/web/src/components/markdown-visual-editor.tsx",
    ],
    446: [
      ".changeset/calm-catalog-administration.md",
      "apps/web/src/components/ui/combobox.tsx",
      "apps/web/src/hooks/use-product-type-configuration.test.tsx",
      "apps/web/src/hooks/use-product-type-configuration.ts",
      "apps/web/src/pages/admin-catalog-workflows.test.tsx",
      "apps/web/src/pages/admin-config-pages.test.tsx",
      "apps/web/src/pages/admin-config-pages.tsx",
      "apps/web/src/pages/admin-makers-page.stories.tsx",
      "apps/web/src/pages/admin-makers-page.tsx",
      "apps/web/src/pages/admin-material-pages.tsx",
      "apps/web/src/pages/admin-settings-page.tsx",
      "apps/web/src/pages/admin-slider-magnet-presets-page.stories.tsx",
      "apps/web/src/pages/admin-slider-magnet-presets-page.tsx",
      "apps/web/src/pages/catalog-image-trash-page.tsx",
    ],
  };
  assert.deepEqual(
    classifyChanges(files[438]).mutationSpecs,
    mutationE2eSpecs.settings,
  );
  assert.deepEqual(
    classifyChanges(files[441]).mutationSpecs,
    mutationE2eSpecs.collections,
  );
  assert.deepEqual(classifyChanges(files[442]).mutationSpecs, []);
  assert.deepEqual(classifyChanges(files[446]).mutationSpecs, [
    ...mutationE2eSpecs.makers,
    ...mutationE2eSpecs.settings,
  ]);
});

test("read-only search and editor PRs do not select mutation fixtures", () => {
  for (const files of [
    [
      "apps/web/src/pages/makers-directory-page.tsx",
      "apps/web/src/routes/collections.index.tsx",
      "apps/web/src/routes/collections_.$userId.$collectionId.tsx",
      "apps/web/src/routes/user.collections.tsx",
      "apps/web/src/routes/user.collections_.$collectionId.tsx",
    ],
    [
      "apps/web/src/components/markdown-editor.tsx",
      "apps/web/src/components/markdown-visual-editor.tsx",
    ],
  ])
    assert.equal(classifyChanges(files).domains.mutation_e2e, false);
  assert.deepEqual(
    classifyChanges([
      "apps/web/src/lib/user-settings-store.ts",
      "apps/web/src/providers/theme-provider.tsx",
    ]).mutationSpecs,
    mutationE2eSpecs.settings,
  );
  assert.equal(
    classifyChanges([
      "apps/web/src/pages/admin-makers-page.tsx",
      "apps/web/src/pages/admin-settings-page.tsx",
    ]).domains.mutation_e2e,
    true,
  );
});

test("classifies shared mutation surfaces by every affected product domain", () => {
  const catalogMutationSpecs = [
    ...mutationE2eSpecs.collections,
    ...mutationE2eSpecs.makers,
  ];
  const enabled = [
    "web",
    "storybook",
    "preview",
    "safe_e2e",
    "mutation_e2e",
    "validation",
  ];

  for (const path of [
    "apps/web/src/lib/catalog-api.ts",
    "apps/web/src/pages/catalog-form-pages.tsx",
  ]) {
    assert.deepEqual(
      classifyChanges([path]),
      expected(enabled, { mutationSpecs: catalogMutationSpecs }),
      path,
    );
  }

  for (const path of [
    "apps/web/src/lib/upload-sessions.ts",
    "apps/web/src/pages/catalog-pages.tsx",
  ]) {
    assert.deepEqual(
      classifyChanges([path]),
      expected(enabled, { mutationSpecs: mutationE2eSpecs.collections }),
      path,
    );
  }
});

test("classifies package paths by affected domains", () => {
  for (const [path, enabled] of [
    ["packages/database/src/schema/product.ts", validationDomains],
    ["packages/services/src/index.ts", validationDomains],
    [
      "packages/markdown/src/index.ts",
      ["scraper", "web", "storybook", "preview", "safe_e2e", "validation"],
    ],
    [
      "packages/queue/src/index.ts",
      ["discord_bot", "scraper", "preview", "validation"],
    ],
    ["packages/json-data/autmog.json", ["validation"]],
    ["packages/lint/index.mjs", ["validation"]],
  ]) {
    assert.deepEqual(classifyChanges([path]), expected(enabled), path);
  }
});

test("classifies workflow and root build configuration conservatively", () => {
  for (const path of [
    ".npmrc",
    ".github/workflows/ci.yml",
    ".github/actions/setup-dependencies/action.yml",
    "scripts/pnpm-install-scope.sh",
    ".github/scripts/ci-log.sh",
    "package.json",
    "pnpm-lock.yaml",
  ]) {
    assert.deepEqual(
      classifyChanges([path]),
      expected(validationDomains),
      path,
    );
  }
});

test("configures Font Awesome authentication in a temporary user config", () => {
  const installScript = readFileSync(
    new URL("./pnpm-install.sh", import.meta.url),
    "utf8",
  );

  assert.match(installScript, /FONTAWESOME_PACKAGE_TOKEN is required/u);
  assert.match(installScript, /umask 077/u);
  assert.match(installScript, /NPM_CONFIG_USERCONFIG/u);
  assert.match(installScript, /trap .*rm -f/u);
});

test("workflow consumers select isolated dependency scopes", () => {
  const expectedScopes = {
    "ci.yml": {
      "classify-changes": "tools",
      metadata: "tools",
      security: "tools",
      "scraper-artifact": "scraper",
      "discord-bot-artifact": "discord-bot",
      "api-artifact": "api",
      "web-artifact": "full",
      lint: "full",
      test: "full",
      "storybook-test": "full",
      "drizzle-check": "database",
    },
    "deploy.yml": {
      "classify-changes": "tools",
      preview: "api",
      e2e: "full",
      "mutation-e2e": "full",
      "development-api": "api",
      "preview-webhook-cleanup": "api",
      production: "api",
      "railway-production": "tools",
      "web-production": "full",
    },
    "logger-live.yml": { "logger-live-axiom": "api" },
    "preview-infrastructure-cleanup.yml": { "preview-closed": "api" },
    "preview-refresh.yml": { refresh: "database" },
    "railway-config.yml": { drift: "tools" },
  };
  for (const [filename, jobs] of Object.entries(expectedScopes)) {
    const workflow = parse(
      readFileSync(
        new URL(`../.github/workflows/${filename}`, import.meta.url),
        "utf8",
      ),
    );
    for (const [name, scope] of Object.entries(jobs)) {
      const steps = workflow.jobs[name].steps;
      const setup = steps.filter(
        (step) => step.uses === "./.github/actions/setup-dependencies",
      );
      assert.equal(setup.length, 1, `${filename}:${name}`);
      assert.equal(setup[0].with.scope, scope, `${filename}:${name}`);
      assert.ok(
        !steps.some((step) => step.with?.cache === "pnpm"),
        `${filename}:${name}`,
      );
    }
  }
});

test("dependency caches isolate scopes and reuse older compatible lockfiles", () => {
  const action = parse(
    readFileSync(
      new URL(
        "../.github/actions/setup-dependencies/action.yml",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  const steps = action.runs.steps;
  const cache = steps.find((step) => step.uses === "actions/cache@v6");
  assert.ok(cache);
  for (const identity of [
    "runner.os",
    "runner.arch",
    "steps.identity.outputs.node",
    "steps.identity.outputs.pnpm",
    "inputs.scope",
    "hashFiles('pnpm-lock.yaml')",
  ]) {
    assert.ok(cache.with.key.includes(`\u0024{{ ${identity} }}`), identity);
  }
  assert.equal(
    cache.with["restore-keys"].trim(),
    cache.with.key.replace("\u0024{{ hashFiles('pnpm-lock.yaml') }}", ""),
  );
  const install = steps.at(-1);
  assert.equal(install.run, './scripts/pnpm-install-scope.sh "$INSTALL_SCOPE"');
  assert.equal(install.if, undefined);
  assert.equal(
    steps.find((step) => step.uses?.startsWith("actions/setup-node@")).with[
      "package-manager-cache"
    ],
    false,
  );
});

test("private package install removes its temporary credentials", () => {
  const directory = mkdtempSync(join(tmpdir(), "fontawesome-install-"));
  const fakePnpm = join(directory, "pnpm");
  const capturedConfig = join(directory, "captured-npmrc");
  const capturedPath = join(directory, "captured-path");

  try {
    writeFileSync(
      fakePnpm,
      `#!/bin/sh
cp "$NPM_CONFIG_USERCONFIG" "$CAPTURED_CONFIG"
printf '%s' "$NPM_CONFIG_USERCONFIG" > "$CAPTURED_PATH"
`,
      { mode: 0o755 },
    );
    execFileSync(
      "/bin/sh",
      [
        fileURLToPath(new URL("./pnpm-install.sh", import.meta.url)),
        "--frozen-lockfile",
      ],
      {
        env: {
          ...process.env,
          CAPTURED_CONFIG: capturedConfig,
          CAPTURED_PATH: capturedPath,
          FONTAWESOME_PACKAGE_TOKEN: "test-token",
          PATH: `${directory}:${process.env.PATH}`,
        },
      },
    );

    assert.equal(
      readFileSync(capturedConfig, "utf8"),
      "//npm.fontawesome.com/:_authToken=test-token\n",
    );
    assert.equal(existsSync(readFileSync(capturedPath, "utf8")), false);
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
});

test("authenticates and clears private package access around every workflow install", () => {
  const workflowsDirectory = fileURLToPath(
    new URL("../.github/workflows", import.meta.url),
  );

  for (const filename of readdirSync(workflowsDirectory).filter((path) =>
    path.endsWith(".yml"),
  )) {
    const workflow = parse(
      readFileSync(
        new URL(`../.github/workflows/${filename}`, import.meta.url),
        "utf8",
      ),
    );

    for (const [jobName, job] of Object.entries(workflow.jobs ?? {})) {
      const steps = job.steps ?? [];
      const installIndex = steps.findIndex(
        (step) =>
          step.uses === "./.github/actions/setup-dependencies" ||
          /(?:^|\n)\s*(?:\.\/)?(?:scripts\/pnpm-install\.sh|pnpm install)\b/u.test(
            step.run ?? "",
          ),
      );
      if (installIndex === -1) continue;

      const permissions = job.permissions ?? workflow.permissions;
      assert.equal(permissions?.contents, "read", `${filename}:${jobName}`);
      assert.equal(
        permissions?.["id-token"],
        "write",
        `${filename}:${jobName}`,
      );

      const packageSecretsIndex = steps.findIndex(
        (step) =>
          step.uses === "Infisical/secrets-action@v1.0.16" &&
          step.with?.["secret-path"] === "tools/github/secrets",
      );
      assert.ok(
        packageSecretsIndex >= 0 && packageSecretsIndex < installIndex,
        `${filename}:${jobName}`,
      );
      const productionInstall =
        filename === "railway-config.yml" ||
        (filename === "deploy.yml" &&
          ["production", "railway-production", "web-production"].includes(
            jobName,
          ));
      assert.equal(
        steps[packageSecretsIndex].with["env-slug"],
        productionInstall ? "prod" : "preview",
        `${filename}:${jobName}`,
      );
      assert.equal(
        steps[installIndex].uses,
        "./.github/actions/setup-dependencies",
        `${filename}:${jobName}`,
      );

      const clearIndex = steps.findIndex(
        (step, index) =>
          index > installIndex &&
          step.run?.includes("FONTAWESOME_PACKAGE_TOKEN="),
      );
      assert.ok(clearIndex > installIndex, `${filename}:${jobName}`);
    }
  }
});

test("passes the preview package token only to Vercel's install process", () => {
  const config = JSON.parse(
    readFileSync(new URL("../apps/web/vercel.json", import.meta.url), "utf8"),
  );

  assert.equal(
    config.installCommand,
    "../../scripts/pnpm-install.sh --frozen-lockfile",
  );
});

test("fetches only the dedicated Axiom management token before deploy checks", () => {
  for (const jobName of ["preview", "development-api", "production"]) {
    const steps = deployWorkflow.jobs[jobName].steps;
    const fetchIndex = steps.findIndex(
      (step) =>
        step.uses === "Infisical/secrets-action@v1.0.17" &&
        step.with?.["env-slug"] === "preview" &&
        step.with?.["secret-path"] === "/tools/github/logger-live" &&
        step.with?.["secret-name"] === "AXIOM_MANAGEMENT_TOKEN",
    );
    const validateIndex = steps.findIndex((step) =>
      step.name?.startsWith("Validate API"),
    );
    const ensureIndex = steps.findIndex(
      (step) =>
        step.name?.startsWith("Ensure") &&
        step.name.includes("Axiom map fields"),
    );

    assert.ok(fetchIndex >= 0 && fetchIndex < validateIndex, jobName);
    assert.match(
      steps[validateIndex].run,
      /for name in [^\n]*AXIOM_MANAGEMENT_TOKEN/u,
      jobName,
    );
    assert.ok(validateIndex < ensureIndex, jobName);
  }
});

test("syncs Font Awesome authentication into Railway before source builds", () => {
  for (const [jobName, environment, configureName, clearName] of [
    [
      "preview",
      "preview",
      "Configure Railway preview variables",
      "Clear Font Awesome package token after Railway preview configuration",
    ],
    [
      "railway-production",
      "prod",
      "Set Railway production metadata",
      "Clear Font Awesome package token after Railway configuration",
    ],
  ]) {
    const steps = deployWorkflow.jobs[jobName].steps;
    const configureIndex = steps.findIndex(
      (step) => step.name === configureName,
    );
    const fetchIndex = steps.findIndex(
      (step, index) =>
        index < configureIndex &&
        step.uses === "Infisical/secrets-action@v1.0.16" &&
        step.with?.["env-slug"] === environment &&
        step.with?.["secret-path"] === "tools/github/secrets",
    );
    const clearIndex = steps.findIndex(
      (step, index) => index > configureIndex && step.name === clearName,
    );

    assert.ok(fetchIndex >= 0, jobName);
    if (jobName === "preview") {
      assert.equal(
        steps[configureIndex].run,
        "pnpm exec tsx scripts/railway-preview-variables.mjs",
      );
    } else {
      assert.match(
        steps[configureIndex].run,
        /variable set FONTAWESOME_PACKAGE_TOKEN[\s\S]*--stdin[\s\S]*--skip-deploys/u,
        jobName,
      );
      assert.match(
        steps[configureIndex].run,
        /pnpm-install\.sh --frozen-lockfile --prefer-offline[\s\S]*variable set RAILPACK_INSTALL_CMD[\s\S]*--stdin[\s\S]*--skip-deploys/u,
        jobName,
      );
    }
    assert.ok(clearIndex > configureIndex, jobName);
  }
});

test("explicitly classifies every tracked repository path", () => {
  const paths = execFileSync("git", ["ls-files"], {
    encoding: "utf8",
    cwd: fileURLToPath(new URL("..", import.meta.url)),
  })
    .trim()
    .split("\n")
    .filter(Boolean);

  assert.deepEqual(classifyChanges(paths).unknownPaths, []);
});

test("assigns every mutation specification to an explicit domain", () => {
  const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
  const specs = execFileSync("git", ["ls-files", "apps/web/e2e/*.spec.ts"], {
    cwd: repositoryRoot,
    encoding: "utf8",
  })
    .trim()
    .split("\n")
    .filter(
      (path) =>
        path &&
        readFileSync(new URL(`../${path}`, import.meta.url), "utf8").includes(
          "@mutation",
        ),
    )
    .map((path) => path.replace(/^apps\/web\//u, ""))
    .sort();

  assert.deepEqual([...allMutationE2eSpecs].sort(), specs);
});

test("returns intentional no-code paths explicitly", () => {
  const paths = [
    "docs/coding-standards-references/testing.md",
    "decisions/data/eng-404-pens-domain-baseline.md",
    ".changeset/calm-rules.md",
    "CONTEXT.md",
    "README.md",
  ];

  assert.deepEqual(
    classifyChanges(paths),
    expected([], { noCodePaths: paths }),
  );
});

test("mixed known paths return an order-independent union", () => {
  const paths = ["apps/api/src/index.ts", "apps/scraper/src/index.ts"];
  const enabled = [
    "api",
    "scraper",
    "preview",
    "safe_e2e",
    "mutation_e2e",
    "validation",
  ];

  assert.deepEqual(classifyChanges(paths), expected(enabled));
  assert.deepEqual(classifyChanges([...paths].reverse()), expected(enabled));
});

test("returns every unknown path and enables every domain", () => {
  const unknownPaths = [
    "tools/new-config.toml",
    "new-root-file.json",
    "new-area/README.md",
  ];

  assert.deepEqual(
    classifyChanges(["apps/web/vite.config.ts", ...unknownPaths]),
    expected(validationDomains, { unknownPaths }),
  );
});

test("reports malformed input and diff failures conservatively", () => {
  for (const files of [null, [null], [""], "apps/web/src/index.ts"]) {
    assert.deepEqual(
      classifyChanges(files),
      expected(validationDomains, { error: "malformed-input" }),
    );
  }

  assert.deepEqual(
    classifyChanges([], { diffFailed: true }),
    expected(validationDomains, { error: "diff-failed" }),
  );
});

test("CLI fails open and exposes a stable error when the diff is unavailable", () => {
  const script = fileURLToPath(
    new URL("./classify-changes.mjs", import.meta.url),
  );
  const allRelevant = `${[
    ...Object.entries(expectedDomains(...validationDomains)).map(
      ([domain, relevant]) => `${domain}=${relevant}`,
    ),
    `mutation_e2e_specs=${JSON.stringify(allMutationE2eSpecs)}`,
    "unknown_paths=[]",
    "classification_error=diff-failed",
  ].join("\n")}\n`;

  for (const baseSha of [undefined, "not-a-commit"]) {
    assert.equal(
      execFileSync(process.execPath, [script], {
        encoding: "utf8",
        env: {
          ...process.env,
          BASE_SHA: baseSha,
          GITHUB_OUTPUT: "",
          HEAD_SHA: "HEAD",
        },
        stdio: ["ignore", "pipe", "ignore"],
      }),
      allRelevant,
    );
  }
});

test("applies persistent label overrides additively", () => {
  assert.deepEqual(
    classifyChanges(["docs/coding-standards-references/testing.md"], {
      action: "labeled",
      labels: ["test:storybook"],
    }),
    expected(["storybook"], {
      noCodePaths: ["docs/coding-standards-references/testing.md"],
    }),
  );
  assert.deepEqual(
    classifyChanges(["apps/api/src/index.ts"], {
      action: "synchronize",
      labels: ["test:storybook"],
    }),
    expected([
      "api",
      "storybook",
      "preview",
      "safe_e2e",
      "mutation_e2e",
      "validation",
    ]),
  );
  assert.deepEqual(
    classifyChanges(["apps/api/src/index.ts"], {
      action: "labeled",
      eventLabel: "triage",
      labels: ["test:storybook", "triage"],
    }),
    expected([]),
  );
  assert.deepEqual(
    classifyChanges(["docs/e2e-testing.md"], {
      action: "labeled",
      eventLabel: "test:e2e",
      labels: ["test:e2e"],
    }),
    expected(["preview", "safe_e2e", "mutation_e2e"], {
      noCodePaths: ["docs/e2e-testing.md"],
    }),
  );
  assert.deepEqual(
    classifyChanges(["apps/scraper/src/index.ts"], {
      action: "synchronize",
      labels: ["test:e2e"],
    }),
    expected(["scraper", "preview", "safe_e2e", "mutation_e2e", "validation"]),
  );
  assert.deepEqual(
    classifyChanges(["future/new-path.ts"], {
      action: "labeled",
      eventLabel: "test:storybook",
      labels: ["test:storybook"],
    }),
    expected(validationDomains, { unknownPaths: ["future/new-path.ts"] }),
  );
});

test("uses the same explicit rules for pushes to main", () => {
  assert.deepEqual(
    classifyChanges(["apps/scraper/src/index.ts"], { eventName: "push" }),
    expected(["scraper", "preview", "validation"]),
  );
  assert.deepEqual(
    classifyChanges(["unknown.config.js"], { eventName: "push" }),
    expected(validationDomains, { unknownPaths: ["unknown.config.js"] }),
  );
});

test("CI keeps required names and gates jobs with one classifier", () => {
  const jobs = ciWorkflow.jobs;

  assert.deepEqual(ciWorkflow.on.pull_request, {
    types: [
      "opened",
      "synchronize",
      "reopened",
      "edited",
      "labeled",
      "unlabeled",
    ],
  });
  assert.deepEqual(ciWorkflow.on.push, { branches: ["main"] });
  assert.ok(jobs["classify-changes"]);
  assert.match(jobs["classify-changes"].if, /action != 'edited'/u);
  assert.match(jobs["classify-changes"].if, /changes\.base != null/u);
  assert.equal(
    jobs["classify-changes"].outputs.unknown_paths,
    "${{ steps.classify.outputs.unknown_paths }}",
  );
  assert.equal(
    jobs["classify-changes"].outputs.mutation_e2e_specs,
    "${{ steps.classify.outputs.mutation_e2e_specs }}",
  );

  assert.equal(jobs.classification.name, "Classification");
  assert.equal(jobs.classification.needs, "classify-changes");
  assert.match(jobs.classification.if, /action != 'edited'/u);
  assert.match(jobs.classification.if, /changes\.base != null/u);
  const requireClassification = jobs.classification.steps.find(
    (step) => step.name === "Require explicit path classification",
  );
  assert.match(requireClassification.run, /Unclassified repository paths:/u);
  assert.match(requireClassification.run, /jq -r/u);

  assert.equal(jobs.metadata.name, "Metadata");
  assert.match(jobs.metadata.if, /github\.event\.action != 'labeled'/u);
  assert.match(jobs.metadata.if, /github\.event\.action != 'unlabeled'/u);
  assert.ok(jobs.metadata.steps.some((step) => step.name === "Lint PR title"));

  for (const [job, name, output] of [
    ["scraper-artifact", "Scraper Artifact", "scraper"],
    ["api-artifact", "API Artifact", "api"],
    ["web-artifact", "Web Artifact", "web"],
    ["lint", "Lint and Typecheck", "validation"],
    ["test", "Test", "validation"],
    ["storybook-test", "Storybook Tests", "storybook"],
    ["drizzle-check", "Drizzle Migration Check", "database_validation"],
  ]) {
    assert.equal(jobs[job].name, name);
    assert.deepEqual(jobs[job].needs, ["security", "classify-changes"]);
    assert.match(jobs[job].if, /needs\.security\.result == 'skipped'/);
    assert.match(jobs[job].if, new RegExp(`outputs\\.${output} == 'true'`));
  }
  assert.match(jobs.security.if, /github\.event\.action != 'edited'/u);
  assert.match(jobs.security.if, /github\.event\.changes\.base != null/u);
  assert.match(jobs.security.if, /github\.event\.action != 'labeled'/);
  assert.equal(jobs.changeset.name, "Changeset");
  assert.match(jobs.changeset.if, /github\.event\.action != 'edited'/u);
  assert.match(jobs.changeset.if, /github\.event\.changes\.base != null/u);
  assert.equal(
    jobs.lint.steps.some((step) => step.name === "Lint PR title"),
    false,
  );
});

test("Deploy gates preview work and runs Playwright in a separate job", () => {
  assert.equal(deployWorkflow.on.pull_request.paths, undefined);

  const jobs = deployWorkflow.jobs;
  assert.ok(jobs["classify-changes"]);
  assert.equal(jobs.preview.needs, "classify-changes");
  assert.match(jobs.preview.if, /outputs\.preview == 'true'/u);

  assert.deepEqual(jobs.e2e.needs, ["classify-changes", "preview"]);
  assert.equal(jobs["mutation-e2e"].needs, "classify-changes");
  assert.doesNotMatch(jobs["mutation-e2e"].if, /needs.preview/u);
  assert.match(jobs.e2e.if, /outputs\.safe_e2e == 'true'/u);
  assert.match(jobs.e2e.if, /outputs\.mutation_e2e == 'true'/u);

  const previewSteps = jobs.preview.steps;
  assert.equal(
    previewSteps.some((step) => /Playwright|E2E/u.test(step.name ?? "")),
    false,
  );

  const e2eSteps = jobs.e2e.steps;
  const githubSecrets = e2eSteps.find(
    (step) => step.name === "Fetch GitHub secrets from Infisical",
  );
  assert.equal(githubSecrets.if, undefined);
  const checkout = e2eSteps.find(
    (step) => step.name === "Check out pull request head",
  );
  assert.equal(checkout.with.ref, "${{ github.event.pull_request.head.sha }}");
  const resolveVercel = e2eSteps.find(
    (step) => step.name === "Resolve Vercel deployment URL",
  );
  assert.equal(
    resolveVercel.env.DEPLOYMENT_ID,
    "${{ needs.preview.outputs.deployment_id }}",
  );
  assert.match(resolveVercel.run, /deployment-url/u);
  assert.ok(e2eSteps.some((step) => step.name === "Run safe E2E smoke tests"));
  assert.ok(
    jobs["mutation-e2e"].steps.some(
      (step) => step.name === "Run mutation tests with disposable Postgres",
    ),
  );
  const mutationStep = jobs["mutation-e2e"].steps.find(
    (step) => step.name === "Run mutation tests with disposable Postgres",
  );
  assert.equal(
    mutationStep.env.E2E_MUTATION_SPECS,
    "${{ needs.classify-changes.outputs.mutation_e2e_specs }}",
  );
  assert.match(mutationStep.run, /readarray -t mutation_specs/u);
  assert.match(
    mutationStep.run,
    /bash scripts\/e2e-mutations.sh "\$\{mutation_specs\[@\]\}"/u,
  );
  assert.ok(
    e2eSteps.some((step) => step.name === "Upload failed Playwright report"),
  );

  const prepareDatabase = previewSteps.find(
    (step) => step.name === "Prepare Neon preview database",
  );
  assert.match(
    prepareDatabase.env.ISOLATION_REQUIRED,
    /outputs\.database_content_changed/u,
  );
});

test("classifies paused Dependabot policy as validated configuration", () => {
  const result = classifyChanges([".github/dependabot.yml"]);
  assert.equal(result.domains.validation, true);
  assert.equal(result.domains.mutation_e2e, false);
  assert.deepEqual(result.unknownPaths, []);
});

test("dependency-only tooling does not request mutation isolation", () => {
  const result = classifyChanges(["pnpm-lock.yaml", "pnpm-workspace.yaml"], {
    dependencyChanges: [],
  });
  assert.equal(result.domains.mutation_e2e, false);
  assert.equal(result.domains.database_validation, false);
  assert.equal(result.domains.validation, true);
});

test("lockfile classification follows runtime consumers instead of build tools", async () => {
  const { findDependencyChanges } = await import("./dependency-changes.mjs");
  const base = `lockfileVersion: '9.0'
importers:
  apps/web:
    dependencies:
      react:
        version: 1.0.0
    devDependencies:
      vite:
        version: 1.0.0
snapshots:
  react@1.0.0: {}
  vite@1.0.0:
    dependencies:
      source-map-js: 1.0.0
  source-map-js@1.0.0: {}
packages:
  react@1.0.0: {}
  vite@1.0.0: {}
  source-map-js@1.0.0:
    resolution: {integrity: old}
`;
  const head = base.replace("integrity: old", "integrity: patched");
  const changes = findDependencyChanges(base, head);
  assert.deepEqual(changes, [
    { path: "apps/web/package.json", runtime: false },
  ]);
  const tooling = classifyChanges(["pnpm-lock.yaml"], {
    dependencyChanges: changes,
  });
  assert.equal(tooling.domains.web, true);
  assert.equal(tooling.domains.safe_e2e, true);
  assert.equal(tooling.domains.mutation_e2e, false);
  const runtime = classifyChanges(["pnpm-lock.yaml"], {
    dependencyChanges: findDependencyChanges(
      base,
      base.replace(
        "react@1.0.0: {}",
        "react@1.0.0: {dependencies: {source-map-js: 1.0.0}}",
      ),
    ),
  });
  assert.equal(runtime.domains.mutation_e2e, true);
});

test("root build and lint policy select safe checks without mutation isolation", () => {
  assert.deepEqual(
    classifyChanges(["turbo.json"]),
    expected([
      "api",
      "discord_bot",
      "scraper",
      "web",
      "storybook",
      "preview",
      "safe_e2e",
      "validation",
    ]),
  );
  assert.deepEqual(
    classifyChanges(["biome.json", "skills-lock.json"]),
    expected(["validation"]),
  );
  const lock = readFileSync(
    new URL("../pnpm-lock.yaml", import.meta.url),
    "utf8",
  );
  return import("./dependency-changes.mjs").then(
    ({ findDependencyChanges }) => {
      assert.deepEqual(findDependencyChanges(lock, lock), []);
      // A pnpm 11 base has only the graph document.
      const graphOnly = lock.slice(lock.indexOf("\n---\n") + 5);
      assert.deepEqual(findDependencyChanges(graphOnly, lock), []);
      const before = lock
        .replaceAll("source-map-js@1.2.2", "source-map-js@1.2.1")
        .replaceAll("source-map-js: 1.2.2", "source-map-js: 1.2.1");
      const result = classifyChanges(["pnpm-lock.yaml"], {
        dependencyChanges: findDependencyChanges(before, lock),
      });
      assert.equal(result.domains.mutation_e2e, false);
      assert.equal(result.domains.database_validation, false);
      assert.equal(result.domains.preview, true);
    },
  );
});

test("unknown graphs stay conservative and explicit E2E overrides tooling-only isolation", () => {
  assert.equal(classifyChanges(["pnpm-lock.yaml"]).domains.mutation_e2e, true);
  assert.equal(
    classifyChanges(["pnpm-lock.yaml"], {
      dependencyChanges: [],
      labels: ["test:e2e"],
    }).domains.mutation_e2e,
    true,
  );
});

test("unresolved workspace links reject dependency classification", async () => {
  const { findDependencyChanges } = await import("./dependency-changes.mjs");
  const lock = `lockfileVersion: '9.0'
importers:
  apps/web:
    dependencies:
      '@package/storage':
        version: link:../../packages/storage
snapshots: {}
packages: {}
`;
  assert.throws(
    () => findDependencyChanges(lock, lock),
    /Unresolved workspace importer/,
  );
});

test("webhook preview label retains schema and runtime mutation isolation", () => {
  for (const file of [
    "packages/database/src/schema/products.ts",
    "apps/api/src/index.ts",
    "apps/web/src/components/collection-form.tsx",
  ]) {
    const regular = classifyChanges([file]);
    const webhook = classifyChanges([file], {
      action: "labeled",
      eventLabel: "preview:webhooks",
      labels: ["preview:webhooks"],
    });
    assert.equal(webhook.domains.mutation_e2e, true, file);
    assert.deepEqual(webhook, regular);
  }
});

test("workspace manifest changes use dependency consumers before enabling mutations", () => {
  for (const file of [
    "package.json",
    "apps/web/package.json",
    "apps/api/package.json",
    "packages/database/package.json",
  ]) {
    assert.deepEqual(
      classifyChanges([file], { dependencyChanges: [] }),
      expected(["validation"]),
      file,
    );
    assert.equal(
      classifyChanges([file], {
        dependencyChanges: [{ path: file, runtime: false }],
      }).domains.mutation_e2e,
      false,
      file,
    );
    assert.equal(
      classifyChanges([file], {
        dependencyChanges: [{ path: file, runtime: true }],
      }).domains.mutation_e2e,
      true,
      file,
    );
  }
});

test("committed workspace scripts select build checks without mutation isolation", async (context) => {
  const { getDependencyChanges } = await import("./dependency-changes.mjs");
  const cwd = mkdtempSync(join(tmpdir(), "manifest-classification-"));
  context.after(() => rmSync(cwd, { recursive: true, force: true }));
  /**
   * Runs Git within the isolated manifest fixture.
   * @param {string[]} args - Git arguments.
   * @returns {string} Trimmed command output.
   * @throws When Git cannot complete the command.
   */
  const git = (args) =>
    execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  git(["init"]);
  git(["config", "user.name", "Fixture"]);
  git(["config", "user.email", "fixture@example.com"]);
  mkdirSync(join(cwd, "apps/api"), { recursive: true });
  writeFileSync(
    join(cwd, "package.json"),
    JSON.stringify({ name: "fixture", version: "1.0.0" }),
  );
  writeFileSync(
    join(cwd, "apps/api/package.json"),
    JSON.stringify({ name: "@app/api", scripts: { build: "old" } }),
  );
  writeFileSync(join(cwd, "pnpm-workspace.yaml"), "packages: [apps/*]\n");
  writeFileSync(
    join(cwd, "pnpm-lock.yaml"),
    "lockfileVersion: '9.0'\nimporters:\n  .: {}\n  apps/api: {}\npackages: {}\nsnapshots: {}\n",
  );
  git(["add", "."]);
  git(["commit", "-m", "base"]);
  const baseSha = git(["rev-parse", "HEAD"]);
  writeFileSync(
    join(cwd, "apps/api/package.json"),
    JSON.stringify({ name: "@app/api", scripts: { build: "new" } }),
  );
  git(["add", "apps/api/package.json"]);
  git(["commit", "-m", "script"]);
  const changes = getDependencyChanges({ baseSha, headSha: "HEAD", cwd });
  assert.deepEqual(changes, [
    { path: "apps/api/package.json", runtime: false },
  ]);
  const result = classifyChanges(["apps/api/package.json"], {
    dependencyChanges: changes,
  });
  assert.equal(result.domains.api, true);
  assert.equal(result.domains.mutation_e2e, false);
  const scriptSha = git(["rev-parse", "HEAD"]);
  writeFileSync(
    join(cwd, "package.json"),
    JSON.stringify({ name: "fixture", version: "2.0.0" }),
  );
  git(["add", "package.json"]);
  git(["commit", "-m", "version"]);
  assert.deepEqual(
    getDependencyChanges({ baseSha: scriptSha, headSha: "HEAD", cwd }),
    [],
  );
  const versionSha = git(["rev-parse", "HEAD"]);
  writeFileSync(
    join(cwd, "package.json"),
    JSON.stringify({
      name: "fixture",
      version: "2.0.0",
      scripts: { diagram: "node diagram.mjs" },
    }),
  );
  git(["add", "package.json"]);
  git(["commit", "-m", "root script"]);
  assert.deepEqual(
    getDependencyChanges({ baseSha: versionSha, headSha: "HEAD", cwd }),
    [{ path: "package.json", runtime: false }],
  );
});

test("audited standalone scripts require validation without preview isolation", () => {
  for (const file of [
    "scripts/audit-bunny-services.mjs",
    "scripts/change-classification.test.mjs",
    "scripts/check-changelog-reminder.mjs",
    "scripts/check-changelog-reminder.test.mjs",
    "scripts/check-jsdoc.mjs",
    "scripts/check-jsdoc.test.mjs",
    "scripts/check-pr-changeset.mjs",
    "scripts/check-pr-changeset.test.mjs",
    "scripts/classify-changes.mjs",
    "scripts/database-change-detection.test.mjs",
    "scripts/dependency-changes.mjs",
    "scripts/developer-commands.test.mjs",
    "scripts/e2e-local-contract.test.mjs",
    "scripts/generate-infrastructure-diagram.mjs",
    "scripts/release.mjs",
    "scripts/release.test.mjs",
    "scripts/security-audit.mjs",
    "scripts/security-policy.test.mjs",
    "scripts/validate-pr.mjs",
    "scripts/validate-pr.test.mjs",
    "scripts/generate-database-schema-diagram.mjs",
    "scripts/database-schema-diagram.template.html",
  ]) {
    assert.deepEqual(classifyChanges([file]), expected(["validation"]), file);
  }
});

test("local database tooling needs no deployment or mutation preview", () => {
  for (const file of [
    "scripts/dev-postgres.mjs",
    "scripts/dev-postgres.test.mjs",
  ])
    assert.deepEqual(classifyChanges([file]), expected(["validation"]), file);
});

test("local scraper tooling gets scraper checks without a mutation preview", () => {
  for (const file of [
    "scripts/dev-scraper.mjs",
    "scripts/scraper-command.mjs",
    "scripts/scraper-redis.mjs",
    "scripts/check-railway-context.mjs",
    "scripts/check-railway-context.test.mjs",
    "scripts/workspace-packages.mjs",
  ]) {
    assert.deepEqual(
      classifyChanges([file]),
      expected(["scraper", "validation"]),
      file,
    );
  }
});

test("the web coverage list needs only validation", () => {
  for (const file of [
    "apps/api/src/web-coverage.ts",
    "apps/api/src/web-coverage.test.ts",
  ]) {
    assert.deepEqual(classifyChanges([file]), expected(["validation"]), file);
  }
});

test("webhook tooling and unreviewed scripts retain mutation coverage", () => {
  assert.equal(
    classifyChanges(["scripts/dev-webhooks.mjs"]).domains.mutation_e2e,
    true,
  );
  assert.deepEqual(
    classifyChanges(["scripts/new-unreviewed-tool.mjs"]),
    expected(validationDomains),
  );
  assert.equal(
    classifyChanges(["scripts/generate-database-schema-diagram.mjs"], {
      labels: ["test:e2e"],
    }).domains.mutation_e2e,
    true,
  );
});
