import { pathToFileURL } from "node:url";

import { getChangedFiles } from "./classify-changes.mjs";

/** Changelog source registry that proves a customer-facing update was considered. */
const changelogRegistry = "apps/web/src/lib/changelog-content.ts";

/**
 * Decides whether changed files need a non-blocking changelog reminder.
 *
 * @param files - Changed repository-relative paths.
 * @returns Whether customer-facing web files changed without the registry.
 */
export function needsChangelogReminder(files) {
  if (files.includes(changelogRegistry)) return false;

  return files.some(
    (file) =>
      !/\.(?:test\.tsx?|stories\.tsx)$/u.test(file) &&
      (file.startsWith("apps/web/src/components/") ||
        file.startsWith("apps/web/src/pages/") ||
        file.startsWith("apps/web/src/routes/") ||
        file === "apps/web/src/styles.css"),
  );
}

/** Emits a GitHub annotation without failing the workflow. */
function main() {
  try {
    const files = getChangedFiles({
      baseSha: process.env.BASE_SHA,
      headSha: process.env.HEAD_SHA,
    });
    if (needsChangelogReminder(files)) {
      console.log(
        "::warning title=Changelog reminder::Customer-facing web files changed without updating apps/web/src/lib/changelog-content.ts. Add a changelog entry when this change should be announced.",
      );
    }
  } catch (error) {
    console.log(
      `::warning title=Changelog reminder unavailable::${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main();
}
