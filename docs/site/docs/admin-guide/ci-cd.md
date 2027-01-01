---
title: CI/CD Pipeline
description: Understand how GitHub Actions builds, tests, and publishes the Inkweld backend image.
---

## Overview

GitHub Actions orchestrates linting, type checking, testing, container publishing and the hosted Cloudflare deploys for Inkweld. Successful pushes to `main` build and push a `:dev` Docker image to GitHub Container Registry (GHCR) and deploy the preview instance, pushes to `production` deploy inkweld.app, and version tags (`v*`) publish the versioned release images, including `:latest`.

## Workflows

### Main CI (`.github/workflows/ci.yml`)

#### CI triggers

- Pushes to `main`
- Pull requests targeting `main`

A newer push to the same ref cancels the run in progress.

#### Jobs

Most jobs run in parallel on Ubuntu runners. Use `bun install --frozen-lockfile` from the repo root.

| Job                                                 | What it does                                                                                                                                                                                                                                   |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **OpenAPI Spec + Client Freshness**                 | Regenerates `backend/openapi.json` and the Angular client (`frontend/src/api-client/**`) and fails if the committed files differ. Fix with `cd backend && bun run generate:openapi && bun run generate:angular-client` (needs a Java runtime). |
| **Lint**                                            | `bun run format:check` (`bun fmt --check` on frontend, backend and docs sources), then `bun run lint` (ESLint rules; ESLint does not check formatting).                                                                                        |
| **Type Check**                                      | `bun run typecheck`: `bun check` over every TypeScript project (frontend app, specs, e2e and Storybook, backend, shared packages). It is the only check on specs, e2e and the backend.                                                         |
| **Unit Tests (Shared Packages)**                    | Coverage runs for `packages/inkweld-prosemirror`, `inkweld-presence`, `inkweld-async`, `inkweld-canvas` and `inkweld-project-library`, plus `bun run test:scripts`.                                                                            |
| **Unit Tests (Frontend) - Shard 1/1**               | Vitest. One shard; raise `shardTotal` in `ci.yml` to split it across runners.                                                                                                                                                                  |
| **Unit Tests (Frontend) - Coverage**                | Merges the shards' coverage reports (runs even if a shard failed, unless the run was cancelled).                                                                                                                                               |
| **Story Tests (Frontend)**                          | Every Storybook story as a Vitest browser test (`npm run test:stories`).                                                                                                                                                                       |
| **Unit Tests (Backend)**                            | Bun test runner with an in-memory database and coverage.                                                                                                                                                                                       |
| **SonarCloud Code Analysis**                        | Scans with the merged coverage. Skipped for Renovate dependency PRs and for pull requests from forks, and waits on the `sonarcloud-analysis` environment.                                                                                      |
| **E2E Tests (Local)**                               | Playwright against the frontend in local (offline) mode.                                                                                                                                                                                       |
| **E2E Tests (Online) - 2 shards**                   | Playwright against a Bun backend.                                                                                                                                                                                                              |
| **E2E Tests (Wrangler) - 3 shards**                 | Playwright against the backend running as a Cloudflare Worker under `wrangler dev` (local D1).                                                                                                                                                 |
| **E2E Tests (Docker) - 2 shards**                   | Playwright against the Docker image.                                                                                                                                                                                                           |
| **E2E Tests (Screenshots)**                         | Builds the docs site, which runs the Playwright tests that capture the documentation screenshots.                                                                                                                                              |
| **Build Frontend for Docker**                       | Pushes to `main` only. Starts after lint, type check, every unit-test job and every e2e job above have passed (SonarCloud is not required). Builds and compresses the Angular app.                                                             |
| **Build Docker (amd64)** / **Build Docker (arm64)** | Pushes to `main` only. Build and push the platform images.                                                                                                                                                                                     |
| **Create Docker Manifest**                          | Pushes to `main` only. Combines the two platform images into the multi-arch `:dev` tag.                                                                                                                                                        |

Pull requests run everything except the four Docker jobs.

Pull requests from forks also skip the jobs that need a secret. GitHub does not pass secrets to `pull_request` runs on forks (they get only a read-only `GITHUB_TOKEN`), so SonarCloud (`SONAR_TOKEN`) and the two PR preview workflows (Cloudflare tokens) would only fail there; a fork's change is scanned by SonarCloud once it lands on `main`. Give a new job that reads a secret other than `GITHUB_TOKEN` the same guard, `github.event.pull_request.head.repo.full_name == github.repository`, as an `&&` operand of its `if:` (a job that also runs on push puts it behind `github.event_name != 'pull_request' ||`, as SonarCloud does). `scripts/workflow-fork-safety.test.mjs` fails when a job on `pull_request` lacks it. Do not switch the job to `pull_request_target` to get the secret: that runs the fork's code with it.

#### Docker tags published from `main`

- `ghcr.io/bobbyquantum/inkweld:dev` (multi-arch manifest)
- `ghcr.io/bobbyquantum/inkweld:dev-amd64`
- `ghcr.io/bobbyquantum/inkweld:dev-arm64`

`:latest` is **not** published from `main`. It only moves when a release is tagged (below) or someone runs the manual publish workflow with the latest option.

### Release Please (`.github/workflows/release-please.yml`)

Runs on every push to `main` and keeps a release PR open (titled
`chore(main): release X.Y.Z`). The PR bumps the version and prepends a
CHANGELOG entry built from the Conventional Commit titles merged since the
last release. Merging it tags `vX.Y.Z`, creates the GitHub release, thanks its
[new contributors](#thanking-new-contributors), and calls the release workflow
below. See [Releasing](#releasing).

Configuration lives in `release-please-config.json` and
`.release-please-manifest.json` at the repository root.

### Release Workflow (`.github/workflows/release.yml`)

Builds the multi-arch (amd64 + arm64) release image from a `vX.Y.Z` tag.

#### Release triggers

- Called by Release Please after it creates a release
- A `v*` tag pushed by hand (used for v1.0.0-beta.1)
- Run by hand with an existing tag, to build a release whose image was never
  published. The floating tags below move to that release, so only use this for
  the newest one.

Tags that Release Please creates with the workflow's `GITHUB_TOKEN` do not
trigger other workflows, which is why it calls this one directly; the tag
push trigger therefore never builds the same release twice. Creating a GitHub
release does not trigger it.

#### Published tags

For `v1.2.3`: `1.2.3`, `1.2`, `1` and `latest`.

For a pre-release such as `v1.0.0-beta.2`: `1.0.0-beta.2` and the channel
`beta`. A release candidate such as `v1.0.0-rc.1` moves both `rc` and `beta`,
so an install on `beta` goes on getting updates when the betas end. Until the
first stable `vX.Y.Z` tag exists, a pre-release also moves `latest`, so the
documented `ghcr.io/bobbyquantum/inkweld:latest` works before 1.0.0. After
that, `latest` only follows stable releases.

### Cloudflare deploys (`deploy-cloudflare*.yml`)

The hosted instances run on Cloudflare (Pages for the frontend, a Worker +
D1 + R2 for the backend). Both are deployed by one reusable workflow,
`.github/workflows/deploy-cloudflare-reusable.yml`, so preview and production
build and ship exactly the same way and only differ in their inputs:

|                            | Preview                                | Production                                                    |
| -------------------------- | -------------------------------------- | ------------------------------------------------------------- |
| Caller workflow            | `deploy-cloudflare.yml`                | `deploy-cloudflare-production.yml`                            |
| Trigger                    | push to `main`                         | push to `production`, or **Run workflow** on `production`     |
| GitHub environment         | `preview`                              | `production`                                                  |
| Concurrency                | newer push cancels a running deploy    | queued, never cancelled mid-deploy                            |
| URL                        | `https://preview.inkweld.app`          | `https://inkweld.app`                                         |
| Pages project              | `inkweld-frontend-preview`             | `inkweld-frontend`                                            |
| D1 database / wrangler env | `inkweld_preview` / `--env preview`    | `inkweld_prod` / `--env production`                           |
| Angular configuration      | `preview` (`environment.preview.ts`)   | `cloudflare` (`environment.cloudflare.ts`)                    |
| First visit                | setup screen, hosted server pre-filled | setup screen, no server suggested (`advertise-server: false`) |

Each run writes `backend/wrangler.toml` from the environment's
`BACKEND_WRANGLER_TOML` variable, generates the frontend environment file
with `frontend/scripts/write-hosted-environment.mjs` (the version comes from
the root `package.json`), builds, deploys Pages, applies D1 migrations
and deploys the Worker. All variables and secrets are read from the GitHub
environment; see [Cloudflare installation](../installation/cloudflare.md#automated-deployment-via-github-actions)
for the full list.

#### Branch model

- `main` is the integration branch. Every merge deploys to preview.
- `production` is a long-lived branch that only ever points at a commit that
  is already on `main`. Pushing to it deploys inkweld.app. Nobody commits to
  it directly and it is never merged back.

#### Promoting a release

Releases promote themselves: when release-please's release build has published
the image, its **Promote to production** job fast-forwards `production` to the
release tag and starts the production deploy
(`scripts/promote-production.mjs`). The release merge to `main` also starts a
preview deploy of that commit, but the job doesn't wait for it to succeed. A
`production` already past the release is left alone. One already at the
release is deployed only if no production deploy has run for that commit, so
re-running the job after a failed deploy start still deploys. To run it by
hand:

```bash
GH_TOKEN=<token> node scripts/promote-production.mjs --repo bobbyquantum/inkweld --tag vX.Y.Z
```

To promote a commit between releases by hand, check it on preview first, then
fast-forward `production` to that exact commit. Push its SHA rather than
`origin/main`, which may have moved on since the check:

```bash
git fetch origin
git push origin <commit-sha>:production
```

The push is rejected unless it is a fast-forward, which keeps production
moving forward along `main`. If the `production` environment has required
reviewers, the deploy waits for an approval in the Actions run. **Run
workflow** on the production workflow redeploys the current `production`
commit (it refuses any other branch).

#### Hotfixes and rollbacks

Fix on `main` like any other change (it reaches preview first), then promote
it. To roll back, revert on `main` and promote the revert; Cloudflare's own
deployment rollback (Workers & Pages → Deployments) is the emergency option,
but D1 migrations are forward-only, so a rolled-back Worker must still work
with the newer schema.

If the release you leave had a higher sync protocol (`PROTOCOL_VERSION` in
`backend/src/config/protocol.ts`), a browser that already ran it shows "Reload
to keep writing" instead of opening projects in the older app, because the
older app can delete content it doesn't know. After a reload, people can choose
to use the older version anyway. Going forward again is the safer way out.
Releases up to 1.0.0-beta.11 don't have this protection: they open the
projects without a warning.

### Manual Docker Publish (`.github/workflows/docker-publish.yml`)

**Use it when** you need a hotfix image or want to test a custom tag without merging to `main`.

- Triggered manually through the Actions UI
- Accepts a custom tag (default `manual`) and a **Also tag as latest** toggle (off by default)

### Other workflows

| Workflow                                                                                      | Trigger                                                            | Purpose                                                                                                           |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| `deploy-pr-preview.yml`                                                                       | PR labelled `deploy:preview:frontend`, and new pushes to such a PR | Deploys the PR's frontend to a Cloudflare Pages branch preview (`https://pr-<number>.<pages project>.pages.dev`). |
| `cleanup-pr-preview.yml`                                                                      | PR closed, or the `deploy:preview:frontend` label removed          | Deletes that PR's Pages deployments.                                                                              |
| `docs.yml`                                                                                    | Push to `main` touching `docs/**`, `backend/openapi.json`; manual  | Builds this documentation site and publishes it to GitHub Pages.                                                  |
| `validate-pr-title.yml`                                                                       | PR opened, edited, synchronized or reopened                        | Requires a Conventional Commit title (`feat`, `fix`, `docs`, `ci`, ...) with a lowercase subject.                 |
| `validate-pr-scope.yml`                                                                       | PR opened, edited, synchronized or reopened                        | Requires the title's scope (if any) to be in `.github/commit-scopes.json`.                                        |
| `deploy-cloudflare.yml`, `deploy-cloudflare-production.yml`, `deploy-cloudflare-reusable.yml` | Push to `main` / push to `production`                              | Hosted deploys, described in the section above.                                                                   |

## Image contents

- Bun runtime with the Hono API surface, compiled into one `inkweld-server`
  binary with `NODE_ENV=production`. The server reads `NODE_ENV` again when it
  starts, so the container's value is the one that applies
- Angular production build served via the `bun-app.ts` static handler
- LevelDB support embedded in the binary, and the `drizzle/` migrations next to it
- Non-root user with `/data` as the writable volume

## Sample runtime configuration

`SESSION_SECRET`, `ALLOWED_ORIGINS` and `WEBAUTHN_RP_ID` are the settings a
production container needs. Without a secret the image generates one in `/data`,
and without an RP ID it uses the first `ALLOWED_ORIGINS` host name. See [Configuration](/docs/configuration) for
the full list.

```bash
 docker run -p 8333:8333 -v inkweld_data:/data \
   -e NODE_ENV=production \
   -e SESSION_SECRET=${SESSION_SECRET} \
   -e ALLOWED_ORIGINS=https://inkweld.example.com \
   -e WEBAUTHN_RP_ID=inkweld.example.com \
   ghcr.io/bobbyquantum/inkweld:latest
```

## Build optimizations

- Docker layer caching in the GitHub Actions cache (BuildKit's `type=gha`)
- No Bun dependency cache, on purpose: a cold install is faster than restoring one (see [Dependency installs](#dependency-installs))
- The frontend is built once and shared with both architectures' image builds

## Dependency installs

Every job that installs dependencies runs `bun install --frozen-lockfile` with no dependency cache. That goes for `ci.yml`, `docs.yml` and the Cloudflare deploy and PR preview workflows, and it is deliberate.

CI used to cache `~/.bun/install/cache` as `Linux-bun-<lockfile hash>` with `restore-keys: Linux-bun-`, so every new lockfile started from the previous lockfile's cache and added to it. Bun never prunes that directory, so the cache only grew. By November 2026 it was 2.4 GB compressed and 10.8 GB unpacked (667,000 files), and 84% of the package data in it was old versions that the lockfile no longer used: 18 versions of `@cloudflare/workerd-linux-64` alone took 2.3 GB. Restoring it needed 13.2 GB of free disk, the archive plus the unpacked files.

GitHub only guarantees 14 GB of free disk on a standard runner. Most `ubuntu-latest` runners are Azure VMs with a 145 GB disk and 85 GB free, but about 1 in 40 (6 of 250 in a survey on 2026-11-02) is an AWS `m8id.xlarge` VM with a 72 GB disk and 13.1 GB free. The restore needed slightly more than that, so on those runners it filled the disk and the job died 70-120 s in, at the cache step, with `System.IO.IOException: No space left on device` for the runner's own `_diag/Worker_*.log`. The failure was intermittent and a re-run passed, which made it look like a flake.

The cache was not paying for itself either. Measured on runners with the same image:

|                       | Cache step | `bun install` | Disk                                    |
| --------------------- | ---------- | ------------- | --------------------------------------- |
| Old cache, 2.4 GB     | 48-87 s    | 3-6 s         | 13.2 GB at the peak, 10.8 GB afterwards |
| No cache (cold start) | none       | 7-12 s        | 1.9 GB                                  |

If a dependency cache ever comes back, key it on the lockfile hash alone, with no `restore-keys`, so it can only hold what the current lockfile needs (380 MB compressed, 1.8 GB unpacked today), and check that restoring it beats a cold install.

## Monitoring builds

- The build status badge in `README.md` reflects the latest `ci.yml` run on `main`
- Published images are listed on the repository's [GHCR package page](https://github.com/bobbyquantum/inkweld/pkgs/container/inkweld)
- GitHub Actions logs retain full console output for every job
- Image metadata embeds the source commit for traceability

## Contributor workflow

1. Create a feature branch
2. Make changes + add tests
3. Push and open a PR
4. CI runs linting, type checking, unit tests and the e2e suites
5. Review + merge to `main`
6. The Docker jobs publish the `:dev` image and preview.inkweld.app is redeployed
7. The change reaches inkweld.app with the next release, or earlier if someone [promotes the commit by hand](#promoting-a-release)

## Releasing

Inkweld follows [Semantic Versioning](https://semver.org/). Versions are
driven by squash-merged PR titles, which must be
[Conventional Commits](https://www.conventionalcommits.org/) (enforced by the
**Validate PR Title** check):

| PR title                                                    | Version bump | In the changelog     |
| ----------------------------------------------------------- | ------------ | -------------------- |
| `fix: …`                                                    | patch        | Bug Fixes            |
| `feat: …`                                                   | minor        | Features             |
| `feat!: …` or a `BREAKING CHANGE:` footer                   | major        | Breaking changes     |
| `perf: …`, `revert: …`                                      | patch        | Performance, Reverts |
| `docs`, `refactor`, `test`, `build`, `ci`, `chore`, `style` | none         | hidden               |

Until 1.0.0 every release is the next release candidate instead (see
[1.0 release candidates](#10-release-candidates)).

Renovate titles every dependency update `chore(deps): …`, so dependency bumps
stay out of the changelog and never cut a release on their own. Retitle a
Renovate PR `fix(deps): …` before merging when the update fixes something
users would notice.

### Commit scopes

A scope is optional, but when a title has one it must be in
`.github/commit-scopes.json`, the approved list (`fix(editor): …`,
`feat(publish): …`). The **Approved Commit Scope** job in
`validate-pr-scope.yml` runs `scripts/check-pr-title.mjs` against it, and
suggests the approved scope when a title uses a known alias (`tree` →
`project-tree`). It skips release-please's own PR, whose
`chore(main): release X.Y.Z` title uses the branch name as its scope.

Each scope also has its own emoji, which goes in front of that scope's entries
in the release notes: `* **editor:** keep the cursor` becomes
`* 📝 **editor:** keep the cursor`. release-please has no option for this, so
after it updates the release PR, `release-please.yml` runs
`scripts/add-scope-emoji.mjs` on the PR: it commits the emoji into the newest
`CHANGELOG.md` section and edits the PR description, which release-please
turns into the GitHub release notes when the PR is merged. The in-app
changelog (About → Changelog) shows them because it renders `CHANGELOG.md`;
the update dialog's highlights drop them along with the scope. Older releases
keep the emoji they shipped with.

To add a scope, add it to `.github/commit-scopes.json` in the PR that needs it:
the check runs on `pull_request` (read-only token) and reads the list from the
PR. `bun run test:scripts` checks the list, including that each
scope has a single emoji no other scope uses.

### Thanking new contributors

release-please's notes name no one, so once it creates a release, the **Thank
new contributors** job of `release-please.yml` runs
`scripts/thank-new-contributors.mjs`. It asks GitHub's generate-notes API
(which only returns text and saves nothing) for the notes of the new tag
against the previous release, the highest version below it with prereleases
included, and appends the `## New Contributors` section to the GitHub release
(one line per person, bots left out). The rest of the release stays as it is,
and the thanks are not added to `CHANGELOG.md`, the in-app changelog or the
update dialog. A release without first-time contributors, or one that already
has the section, is left alone, so running it twice adds nothing twice. The job
is best effort: if it fails, the Docker release still runs and the workflow
run still succeeds. To add the section afterwards, or to see what it would
add, run the script with `gh` signed in (drop `--dry-run` to edit the
release):

```bash
node scripts/thank-new-contributors.mjs --repo bobbyquantum/inkweld --tag vX.Y.Z --dry-run
```

### What users see when a release lands

PR titles also reach users inside the app. After `ng build`,
`frontend/scripts/write-sw-app-data.ts` writes the version (from the root
`package.json`) and up to five highlights for each of the last ten
`CHANGELOG.md` releases (Features first, release-please's scope and links
removed) into the `appData` of `ngsw.json`. Every frontend build that runs
`copy-licenses.mjs` runs it too. When the service worker finds the new build,
the open app downloads it and shows a small card in the corner, "Inkweld X is
ready". Clicking **Update** there opens a dialog made from that `appData`:

- The title says what kind of update it is: a beta, a release candidate, a
  stable release, or a major, minor or patch update.
- It lists the highlights of every release since the version the user is
  running, then "…and N more changes".
- A preview build between releases keeps the released version, and a build
  without `appData` has no notes: the card says "An update is ready", and
  **Update** installs it at once. The same goes for a release without
  highlights.

After an update, the app shows a one-time "Updated to Inkweld X · What's new"
notice with a link to About → Changelog, once per browser. It skips that
notice when the user already saw the highlights when updating, and on a
browser's first run. `assets/CHANGELOG.md` is served `no-cache` (in
`_headers` and the Bun server), and the app fetches it as
`assets/CHANGELOG.md?v=<version>`, so the changelog page is never out of
date. The query matters because releases up to 1.0.0-beta.1 served the file
`immutable` for a year: browsers that opened the changelog then would keep
showing that copy. Translations and project templates also keep their names
from release to release, and are served and fetched the same way
(`frontend/src/app/utils/versioned-asset.ts`).

Nothing in a release needs doing by hand for the in-app changelog:
release-please writes the new section into `CHANGELOG.md` in the release PR,
merging it pushes to `main` and deploys the preview, and every install copies
the file into the frontend (`frontend/scripts/copy-changelog.mjs`).

### 1.0 release candidates

Inkweld is feature complete for 1.0. The betas ended with 1.0.0-beta.13, and
the release candidates are for testing and bug fixing.
`release-please-config.json` sets `"versioning": "prerelease"` and
`"prerelease": true`, so every release PR is the next release candidate
(`1.0.0-rc.1` → `1.0.0-rc.2`), whatever the commit types, and its GitHub
release is marked as a pre-release.

`"prerelease-type"` does not rename a series that is running: release-please
only counts up the number at the end of the last version. It took a
`Release-As: 1.0.0-rc.1` footer to go from the betas to the release candidates
(see [Forcing a version](#forcing-a-version)).

#### Releasing 1.0.0

When the release candidates are done, merge a PR that sets
`"prerelease": false` in `release-please-config.json` (leave
`"versioning": "prerelease"` in place). The release PR then proposes `1.0.0`
instead of the next release candidate. If nothing user-facing has merged since
the last one, also put a `Release-As: 1.0.0` footer in that PR, so that the
release PR opens (see [Forcing a version](#forcing-a-version)). Before merging
that release PR, edit its CHANGELOG entry into an overview of 1.0.0 (the
pre-release entries stay below it). From then on, versions bump normally
(`fix` → 1.0.1, `feat` → 1.1.0). To run a beta series later, set
`"prerelease": true` again and add a `Release-As: 1.1.0-beta.1` footer to the
PR that starts it.

### Making a release

1. Merge PRs to `main` as usual. Release Please keeps the release PR up to
   date with the next version and the generated changelog entry.
2. Review the release PR and edit its CHANGELOG entry if needed.
3. Merge it. Release Please tags `vX.Y.Z`, creates the GitHub release, and the
   release workflow publishes the Docker image. The release is then deployed to
   inkweld.app.

The release PR is opened with `GITHUB_TOKEN`, so pull-request workflows (CI,
PR title validation) do not run on it. It only changes version strings and
`CHANGELOG.md`, and the merge to `main` runs CI as usual.

### Forcing a version

A commit on `main` with a `Release-As: X.Y.Z` footer sets the version of the
next release. A squash merge here keeps only the PR title, so put the footer in
the PR description instead, in a block that release-please reads in place of the
commit message:

```text
BEGIN_COMMIT_OVERRIDE
chore: start the release candidates for 1.0

Release-As: 1.0.0-rc.1
END_COMMIT_OVERRIDE
```

The block has to be in the description when the PR is merged. Its first line
appears in the changelog, whatever its type, and it opens the release PR even
if nothing else user-facing has merged. It counts for one release only.

### Where the version lives

Release Please updates all of these in the release PR. Do not bump them by
hand:

- `package.json`, `frontend/package.json`, `backend/package.json`
- `backend/src/config/env.ts` and `frontend/src/environments/environment*.ts`,
  on the lines marked `// x-release-please-version`. A new hardcoded version
  needs the same marker and an entry under `extra-files` in
  `release-please-config.json`.

The hosted Cloudflare builds write their environment file with
`frontend/scripts/write-hosted-environment.mjs`, which reads the version from
the root `package.json`; the PR preview reads `frontend/package.json`. The in-app changelog
(About → Changelog) reads `CHANGELOG.md`, so its `## [X.Y.Z]` headings must keep the format Release
Please writes.

The OpenAPI `info.version` is the API contract version, not the app version,
and is not tied to releases.

### Deploying inkweld.app

A release made by merging the Release Please PR is deployed to inkweld.app as
well, by fast-forwarding the `production` branch to the release tag. A release
published any other way (a pushed tag, or `release.yml` run by hand) is not:
promote it yourself, as [Promoting a release](#promoting-a-release) describes.

### Repository settings

Release Please needs **Settings → Actions → General → Allow GitHub Actions to
create and approve pull requests** to open its release PR.

## Wrangler version pin

`backend/package.json` pins `wrangler` to an **exact** `4.116.0` (no caret), and Renovate is disabled for it in `renovate.json`. Do not change it to a range.

- **Why**: wrangler ≥ 4.121 pulls miniflare 5.x-alpha, where any transient ProxyWorker disconnect ("Network connection lost.") makes `wrangler dev` exit with an **empty** `[ERROR]` mid-run, and every test after it fails with `ECONNREFUSED ::1:9333`. This flaked the `e2e-wrangler` job constantly after the 2026-08-12 lockfile maintenance (#1300). It does not reproduce on dev machines; CI runner contention provides the dropped connections.
- **Upstream**: cloudflare/workers-sdk#15317 (also #15203, #4562). 4.116.0 is the last release on the miniflare 4.x line.
- **The pin alone is not enough**: 4.116.0 has the same defect at a lower frequency (two crashes on 2026-08-25 while pinned). The mechanism: a client aborting an in-flight request rejects the ProxyWorker's internal proxy fetch with "Network connection lost."; the ProxyWorker posts a `type: "error"` message; `DevEnv.handleErrorEvent` re-emits it as a fatal `"error"` event; the dev command's `await events.once(devEnv, "teardown")` rejects (Node's `events.once` rejects on `"error"`), and the process exits.
- **Local patch**: `backend/patches/wrangler@4.116.0.patch` (applied through `patchedDependencies` in `backend/package.json`) makes "Error inside ProxyWorker" events non-fatal. They log as `Non-fatal error in ProxyController: ...` warnings, the affected request fails, and the server keeps running. It also fixes `castErrorCause` so the cause's message and stack reach the log instead of an empty `[ERROR]`. To reproduce, send POSTs with a partial body and reset the socket mid-request: unpatched wrangler dies on the first one, patched wrangler logs a warning and keeps serving.
- **Unpin when** #15317 ships a fixed release: restore `"wrangler": "^<ver>"`, re-lock, drop the patch (`backend/patches/` + `patchedDependencies`), and re-enable the Renovate rule. If you bump wrangler while the patch is still needed, regenerate it against the new version (`bun patch wrangler`); a stale version key in `patchedDependencies` fails the install.
- The wrangler e2e job sets `WRANGLER_LOG=debug` + `WRANGLER_LOG_PATH` and uploads wrangler's diagnostic log as an artifact (`wrangler-diag-log-shard-*`). The real crash cause only appears there, not in the console's empty `[ERROR]`.
- **Retries (since 2026-09-09)**: `playwright.wrangler.config.ts` retries once in CI like the online/local/docker configs. It used to be `retries: 0` so a backend crash would surface immediately, but with the crash fixed the only thing that caught was one-off frontend flakes (a page that never rendered after `goto`, a UI race) that hit the other jobs at the same rate and pass there on retry. Don't set it back to 0 to find bugs: every e2e job traces the first attempt of each test (`trace: 'retain-on-first-failure'`) and uploads `frontend/test-results/` as `playwright-test-results-*` even when the job is green. Open a flaky test's trace with `npx playwright show-trace <trace.zip>`.

## Troubleshooting CI failures

- Inspect the failing job logs in GitHub Actions
- A job that dies early with no log at all (the log API answers 404) may have run out of disk. Read the error from the job's annotations with `gh api repos/<owner>/<repo>/check-runs/<job id>/annotations`; a full disk shows as `System.IO.IOException: No space left on device` for the runner's own `_diag/Worker_*.log`. A standard runner only guarantees 14 GB of free disk, so keep what a job writes well under that (see [Dependency installs](#dependency-installs)).
- Run `bun run verify` from the repo root locally, and `docker build .` if a Docker job failed
- Verify that secrets (GHCR token, etc.) exist in repository settings
- Re-run failed jobs from the Actions UI once the issue is fixed
