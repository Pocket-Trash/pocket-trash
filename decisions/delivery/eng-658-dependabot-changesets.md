# Dependabot Changeset pilot

The PR #502 foundation shipped paused (`open-pull-requests-limit: 0`, `yaml`
only). The pilot now runs with a cap of 2 and four candidates: `yaml`, `turbo`
and `tailwind-merge` as the compatible group, and `jsdom` 30 → 31 as the major.
ENG-663–667 have merged, so no manually owned refresh overlaps these packages.
Each has a release older than the seven-day cooldown, and `increase` raises
each manifest minimum.
Compatible updates form one group; majors stay separate for human assessment.
The schedule is Monday 04:00 America/Toronto with seven-day cooldown.
Explicit `target-branch: main` keeps these version-update settings separate from
security-update configuration under GitHub's documented target-branch behavior.
Existing audits, alert settings and security PR controls are unchanged.

The writer runs trusted base code under `pull_request_target`. It reads actual
PR identity, repositories, head, changed files and manifests through GitHub APIs.
It never checks out, installs or executes the PR head. It accepts dependency-only
stable patch/minor changes in known manifests, preserves valid human Changesets,
and leaves unknown, major and lock-only cases for assessment. Root tooling maps
to the actual apps; package-local updates map to their known package.

The only generated path is `.changeset/dependabot-<PR>.md`, with patch impact.
Commits use `[dependabot skip]`; an unchanged marker is a no-op. Bot refreshes
can regenerate a stale marker. Per-PR concurrency and a non-forcing Git ref
update parented to the inspected head prevent overwriting a changed branch.
Unexpected files, unrelated human commits and API failures stop the writer.

## Activation and proof

1. Merge this paused foundation after review. The trusted workflow must exist
   on the PR base before it can be exercised as designed.
2. Provision repository-scoped Dependabot secrets `FONTAWESOME_PACKAGE_TOKEN`,
   `INFISICAL_GITHUB_IDENTITY_ID`, `INFISICAL_PROJECT_SLUG`, `INFISICAL_DOMAIN`
   and `INFISICAL_OIDC_AUDIENCE` from the existing configuration. Font Awesome
   is scoped to npm.fontawesome.com. Existing CI retains read tokens and its
   explicit per-job OIDC permissions; the writer receives no Infisical secrets.
3. Set the cap to 2 for four candidates (activated 2026-12-19). `yaml` and
   `turbo` are root tooling and map to the apps. `tailwind-merge` is local to
   `@app/web`. They form the compatible group. `jsdom` 30 → 31, a test-only
   `@app/web` dev dependency, is the separate major: the writer must refuse it
   and leave the PR merge-blocked. Verify the real bot PR, generated
   marker and final amended SHA. Observe GitHub's actual approval/run behavior;
   a maintainer may need to approve CI. GITHUB_TOKEN writes can suppress new
   workflow events, so missing checks are a blocker, not a passing result.
4. Require normal checks on the final head. Test bot refresh/idempotency and
   human-impact handling for a major fixture. Do not auto-approve, automerge
   or mark checks passed.
5. Record the proven immutable writer/workflow revision and package mapping in
   the project audit before ENG-659–662 consume the contract. After successful
   pilot qualification, test the planned cap 10, then restore paused broad
   version updates until ENG-668 enables full maintenance after refresh merges.

## Writer App token (ENG-783)

The pilot proved the `GITHUB_TOKEN` path: GitHub held CI on every marker head
as `action_required` until a maintainer approved it, on #561 before and after a
refresh. Roy chose a dedicated GitHub App instead, so CI runs on the final head
without a click. The App has Contents write and Pull requests read on this
repository only, and no webhook. Its client ID and private key,
`DEPENDABOT_CHANGESET_APP_CLIENT_ID` and `DEPENDABOT_CHANGESET_APP_PRIVATE_KEY`,
are secrets of the `dependabot-changesets` environment, whose deployment
branches are limited to `main`. The writer job names that environment, and
`pull_request_target` runs it from `main`. A Dependabot-triggered
`pull_request_target` run does not read Dependabot secrets: the first live run
on #561 got empty values from them. Fork PRs cannot reach the key, because
`pull_request_target` runs the base workflow. Only runs
whose actor is Dependabot mint a repository-scoped token, just before the
writer. The App's own marker push and any human push re-run the writer with
the read-only `GITHUB_TOKEN` (`contents` and `pull-requests` read): a matching
marker is a no-op, a human commit still fails and any needed write gets a 403.
The workflow names the App login `pocket-trash-changesets[bot]` as the only
accepted marker author, and the writer stops if the minted App differs. A
leftover `github-actions[bot]` marker needs a Dependabot refresh. Without App
secrets the mint fails, no marker lands and the Changeset gate keeps the PR
blocked.

Proven on #561 on 2026-12-19: the marker `a41b83c` was authored by
`pocket-trash-changesets[bot]`, CI, Deploy (preview) and Logger Live started and
passed on it with no approval, and the App-triggered writer re-run skipped the
mint and exited without a write.

Exposure: as a repository Actions secret, any non-fork workflow run, including
`push` and `pull_request` runs from branches here, could read the App key. A
leaked key keeps minting write tokens after the leaker loses access, and its
commits pass the marker-author check. The `main`-only environment closes that:
branch workflows cannot deploy to it, so only workflows merged to `main` can
read the key. Rotate the key if a `main` workflow ever exposes it.

Trade-off: the approval click was also a human gate before CI, with its
secrets, ran a dependency update. The seven-day release age, build-script
allow-list and audit gates remain the controls for that code.

A failed pilot rolls back only the new version-update automation to cap 0.
Retain security alerts, audits and merge gates. No release, production deployment
or reviewer promotion belongs to this workflow.

The real pilot and immutable contract remain unproven until the merged-base
run and final-head checks succeed. This foundation does not complete ENG-658.

Sources: [project audit](https://linear.app/pocket-trash/document/dependency-policy-audit-current-78edd78bd2e9),
[GitHub Dependabot options](https://docs.github.com/en/code-security/reference/supply-chain-security/dependabot-options-reference).
