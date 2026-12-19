# GitHub Infisical OIDC

GitHub Actions reads workflow secrets from Infisical at runtime with OIDC. GitHub
repository secrets only bootstrap that connection.

## Infisical Paths

| Path | Purpose |
| --- | --- |
| `tools/github/infisical-connection` | Secrets Sync source for GitHub repository bootstrap secrets. |
| `tools/github/secrets` | Runtime workflow values fetched by GitHub Actions through OIDC. |
| `/tools/github/logger-live` | Preview Axiom credentials used by Logger Live and the management token used by deployment map-field checks. |
| `/tools/github/preview-cleanup` | Preview Bunny Storage credentials used by infrastructure cleanup. |

Configure `tools/github/infisical-connection` in Infisical production and sync
these values to GitHub repository secrets:

- `INFISICAL_GITHUB_IDENTITY_ID`
- `INFISICAL_REVIEW_IDENTITY_ID`
- `INFISICAL_PROJECT_SLUG`
- optional `INFISICAL_DOMAIN`
- optional `INFISICAL_OIDC_AUDIENCE`

Store common workflow runtime values in `tools/github/secrets` with normalized
names in each Infisical environment. Use `preview` for pull request, refresh,
and Discord jobs. Use `prod` for release and manual main deploy jobs. Logger
Live reads its Axiom values from preview `/tools/github/logger-live`; deploy
jobs fetch only `AXIOM_MANAGEMENT_TOKEN` from that path for dataset map-field
checks. Preview infrastructure cleanup reads its Bunny Storage values from
`/tools/github/preview-cleanup`.

| Value | Preview | Prod |
| --- | --- | --- |
| `AXIOM_EDGE_DOMAIN` | Optional | Optional |
| `BUNNY_API_KEY` | Required for complete erasure | Required for complete erasure |
| `BUNNY_CDN_TOKEN_KEY` | Required for complete erasure | Required for complete erasure |
| `BUNNY_PULL_ZONE_ID` | Required for complete erasure | Required for complete erasure |
| `CLERK_SECRET_KEY` | Required | Required |
| `FONTAWESOME_PACKAGE_TOKEN` | Required | Required |
| `NEON_API_KEY` | Required | Required |
| `NEON_DATABASE_NAME` | Required | Required |
| `NEON_DATABASE_USER` | Required | Required |
| `NEON_PROJECT_ID` | Required | Required |
| `POCKET_TRASH_DB_PREVIEW_APP_CLIENT_ID` | Required | - |
| `POCKET_TRASH_DB_PREVIEW_APP_PRIVATE_KEY` | Required | - |
| `RAILWAY_API_TOKEN` | Required | Required |
| `RAILWAY_PROJECT_ID` | Required | Required |
| `VERCEL_PROJECT_ID` | Required | Required |
| `VERCEL_ORG_ID` | Required | Required |
| `VERCEL_TOKEN` | Required | Required |

The API deployment resolves `DATABASE_URL` from the matching Neon branch rather
than storing it in `tools/github/secrets`. Preview deployments pass their Worker
URL to the matching Vercel branch as `API_URL`; production uses
`https://api.pocket-trash.app` in the Vercel production environment.

Each job that installs repository dependencies fetches
`FONTAWESOME_PACKAGE_TOKEN` before running `scripts/pnpm-install.sh`. The script
binds it to `npm.fontawesome.com` through a temporary user config, and the job
blanks it from `GITHUB_ENV` after installation. Fork contributors need their own
Font Awesome Pro package access
for local installation. Upstream workflows for fork-origin pull requests cannot
receive the Infisical bootstrap secrets, so their authenticated install jobs
cannot run successfully.

## Machine Identity

Create one Infisical machine identity with GitHub OIDC auth for
`Pocket-Trash/pocket-trash`. Grant it read access to `tools/github/secrets` in
the `preview` and `prod` environments, plus `/tools/github/logger-live` and
`/tools/github/preview-cleanup` in the `preview` environment.

Restrict the OIDC subject to the contexts this repo uses:

- `repo:Pocket-Trash/pocket-trash:pull_request`
- `repo:Pocket-Trash/pocket-trash:ref:refs/heads/main`
- `repo:Pocket-Trash/pocket-trash:ref:refs/tags/v*`

Use `https://github.com/Pocket-Trash` as the audience unless
`INFISICAL_OIDC_AUDIENCE` is synced to GitHub.

## PR Review Project

PR review secrets live in a separate Infisical project, `Pocket Trash PR Review
Tool` (`b76f9e1a-177b-4503-be08-127c621d392a`), at `/` in `prod`. CI jobs run
pull request code with the identity above, so never add that identity to this
project or copy these secrets into the main one.

The `github-pr-review` identity has the Viewer role in this project only. Its
ID is synced to GitHub as `INFISICAL_REVIEW_IDENTITY_ID`. Its OIDC auth needs
all three restrictions:

- **Subject:** `repo:Pocket-Trash@299726753/pocket-trash@1281488141:*`. Any
  repository can call the public `pr-review-tool` workflow and choose where its
  token is sent, so only this repository may log in. The IDs come from
  `gh api repos/Pocket-Trash/pocket-trash/actions/oidc/customization/sub`.
- **`ref` claim:** `refs/heads/main`. A workflow added on a pull request branch
  could call the same workflow, so only runs on `main` may log in.
  `pull_request_target`, `issue_comment` and the manual check all run there.
- **`job_workflow_ref` claim:** one of these, written as
  `{<first>,<second>}`:
  - `Pocket-Trash/pr-review-tool/.github/workflows/run-review.yml@refs/tags/current-release`
  - `Pocket-Trash/pocket-trash/.github/workflows/pr-visuals-credentials.yml@refs/heads/main`

The project holds `OPENROUTER_API_KEY` for visuals, `CLAUDE_CODE_OAUTH_TOKEN`
for code reviews and `PR_REVIEW_APP_PRIVATE_KEY` for the GitHub App. `PR
Visuals` and `PR Review` run only while the repository variables
`PR_VISUALS_ENABLED` and `PR_REVIEW_ENABLED` are `true`. Both use the same
`run-review.yml`, so the claims above cover them.

After changing the identity or a secret, run the `PR Visuals credential check`
workflow on `main`. It reads each of the three secrets.

To turn on code reviews:

1. Add `CLAUDE_CODE_OAUTH_TOKEN` to the project. Until then the check's
   `analysis (claude)` job fails; the visuals jobs are unaffected.
2. Promote a `pr-review-tool` release that runs the review lane.
3. Run the credential check on `main` and confirm all three jobs pass.
4. Set the repository variable `PR_REVIEW_ENABLED` to `true`.

To turn reviews off, delete the variable or set it to anything else.

## GitHub Cleanup

Before opening the PR, confirm the required Infisical paths are populated and
the bootstrap sync has run. Then delete legacy provider secrets from GitHub so
workflow failures expose missing Infisical values immediately.

Keep only:

- `INFISICAL_GITHUB_IDENTITY_ID`
- `INFISICAL_REVIEW_IDENTITY_ID`
- `INFISICAL_PROJECT_SLUG`
- optional `INFISICAL_DOMAIN`
- optional `INFISICAL_OIDC_AUDIENCE`
