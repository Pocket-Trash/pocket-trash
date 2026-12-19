# Dependencies and secrets

- Respect release-age policy in [pnpm-workspace.yaml](../../pnpm-workspace.yaml): external releases must mature seven days; missing publication times and noncompliant lockfiles fail installs.
- For urgent security releases, use only reviewed exact-version exceptions in `minimumReleaseAgeExclude`, with Linear issue, reason and UTC maturity/removal time in a YAML comment; remove after maturity. Never lower the age or add scope wildcards. Preserve existing organization-package exemptions.
- Roy's user-managed `@awesome.me/kit-64c2f1f813` has a permanent package-name age exception, covering generated revisions of that same Kit. Keep exact pins, lockfile integrity, inventory review and audit gates. Other Kits and Font Awesome packages retain the seven-day rule. See the [Kit trust decision](../../decisions/security/eng-687-user-managed-font-awesome-kit.md).
- Write security overrides in `pnpm-workspace.yaml` as caret floors on the patched release, such as `"hono@4": "^4.13.24"`, so lockfile refreshes can move them within the major. Keep compatibility pins (`drizzle-orm`, the `expo-sqlite` exclusion, `lightningcss`) exact. `scripts/security-policy.test.mjs` enforces both.
- Run `pnpm security:audit` for dependency/lockfile changes and before builds/deployments. [Release security governance](../release.md#dependency-security) owns Roy-approved vulnerability exceptions and expiry tracking; do not bypass it.
- Keep server secrets out of browser code. Only [approved build aliases](../../apps/web/vite.config.ts) expose public values as `VITE_`; installation tokens are server/tooling-only.
- Keep runtime schemas authoritative; follow [environment placement](../environment-variables.md) for provider/tooling paths, environment separation and cross-runtime secret constraints.

The `tsc` build/typecheck executable comes from TypeScript 7 through the
`@typescript/native` alias. The `typescript` alias supplies Microsoft's
TypeScript 6 compatibility API for ESLint and the JSDoc checker. Keep both
aliases together when updating the compiler; TypeScript 7.0 has no compiler API.
See [Microsoft's side-by-side setup](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/#running-side-by-side-with-typescript-60).
