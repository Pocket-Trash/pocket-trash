import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parse } from "yaml";

/** Parsed version-update configuration under test. */
const config = parse(readFileSync(".github/dependabot.yml", "utf8"));
/** Parsed trusted writer workflow under test. */
const workflow = parse(
  readFileSync(".github/workflows/dependabot-changeset.yml", "utf8"),
);

test("pilot is capped, age constrained and limited to its candidate set", () => {
  assert.equal(config.version, 2);
  assert.equal(config.updates.length, 1);
  const update = config.updates[0];
  assert.equal(update["package-ecosystem"], "npm");
  assert.equal(update.directory, "/");
  assert.equal(update["target-branch"], "main");
  assert.deepEqual(update.schedule, {
    interval: "weekly",
    day: "monday",
    time: "04:00",
    timezone: "America/Toronto",
  });
  assert.equal(update["open-pull-requests-limit"], 2);
  assert.equal(update.cooldown["default-days"], 7);
  assert.deepEqual(
    update.allow.map((rule) => rule["dependency-name"]),
    ["yaml", "turbo", "tailwind-merge", "jsdom"],
  );
  assert.deepEqual(update.groups.compatible["update-types"], [
    "patch",
    "minor",
  ]);
  assert.equal(update.groups.compatible["applies-to"], "version-updates");
  assert.deepEqual(update["commit-message"], {
    prefix: "chore",
    include: "scope",
  });
  assert.deepEqual(update.registries, ["fontawesome"]);
  assert.equal(
    config.registries.fontawesome.url,
    "https://npm.fontawesome.com",
  );
  assert.equal(
    config.registries.fontawesome.token,
    "${{ secrets.FONTAWESOME_PACKAGE_TOKEN }}",
  );
});

test("writer uses a trusted base checkout and a narrow App token for its marker", () => {
  assert.ok(workflow.on.pull_request_target.types.includes("synchronize"));
  assert.deepEqual(workflow.permissions, {
    contents: "read",
    "pull-requests": "read",
  });
  assert.equal(
    workflow.jobs.marker.if,
    "github.event.pull_request.user.login == 'dependabot[bot]'",
  );
  assert.equal(workflow.jobs.marker.environment, "dependabot-changesets");
  assert.equal(workflow.concurrency["cancel-in-progress"], true);
  const steps = workflow.jobs.marker.steps;
  assert.equal(steps[0].with.ref, "${{ github.event.pull_request.base.sha }}");
  assert.equal(steps[0].with["persist-credentials"], false);
  for (const step of steps.filter((step) => step.uses))
    assert.match(step.uses, /@[a-f\d]{40}$/u, step.uses);
  assert.ok(!steps.some((step) => step.run?.includes("install")));
  const mint = steps.findIndex((step) =>
    step.uses?.startsWith("actions/create-github-app-token@"),
  );
  const writer = steps.findIndex(
    (step) => step.run === "node scripts/dependabot-changeset.mjs",
  );
  assert.ok(mint >= 0 && mint === writer - 1);
  assert.equal(steps[mint].id, "app-token");
  assert.equal(steps[mint].if, "github.actor == 'dependabot[bot]'");
  assert.deepEqual(steps[mint].with, {
    "client-id": "${{ secrets.DEPENDABOT_CHANGESET_APP_CLIENT_ID }}",
    "private-key": "${{ secrets.DEPENDABOT_CHANGESET_APP_PRIVATE_KEY }}",
    owner: "${{ github.repository_owner }}",
    repositories: "${{ github.event.repository.name }}",
    "permission-contents": "write",
    "permission-pull-requests": "read",
  });
  assert.deepEqual(steps[writer].env, {
    GITHUB_TOKEN: "${{ steps.app-token.outputs.token || github.token }}",
    MARKER_AUTHOR: "pocket-trash-changesets[bot]",
    MINTED_APP_SLUG: "${{ steps.app-token.outputs.app-slug }}",
    PR_NUMBER: "${{ github.event.pull_request.number }}",
  });
});
