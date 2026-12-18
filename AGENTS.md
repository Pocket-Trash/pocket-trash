# Agent instructions

Before changing code or repository documentation, read the [coding standards](docs/coding-standards.md)
and every reference relevant to the change. The index covers state management,
JSDoc, localization, UI design, accessibility, icons, logging, package boundaries,
TypeScript/React, formatting, API contracts, database changes, testing and
validation, dependencies/secrets, and documentation placement.

A change that adds or changes a user action in the web app includes the API
change in the same PR, or a `planned` entry in `apps/api/src/web-coverage.ts`.
See [API contracts](docs/coding-standards-references/api-contracts.md).

Pocket Trash agent skills come from the `pt` plugin (`$pt:<skill>` in Codex,
`/pt:<skill>` in Claude Code). This repository commits no skill copies; change
skills in the Pocket Trash skills repository. `pnpm install` also links the
skills that approved dependencies ship, such as `drizzle-kit` and TanStack
Router, Start, and Table, into `.claude/skills/` and `.agents/skills/`;
`permissions` in `pnpm-workspace.yaml` lists the approved packages.
