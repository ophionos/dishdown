# Dishdown

A self-hosted web app for Markdown recipes, dated meal plans and a multi-language shopping
list (English and European Portuguese so far). Display name: "Dishdown: Redom Kitchen".
Public repository: `ophionos/dishdown`.

## Where things are decided

- **`docs/architecture.md`** holds the rules the code must keep, and the reasons. Read the
  section for the area before you propose a change there.
- **GitHub issues** hold the work. Read the issue before you start, and record the facts a
  later session needs as issue comments, not only in the conversation.
- An issue with the `needs-decision` label is not ready. Ask the user, write the decision
  as a comment on the issue, remove the label, then build.
- A change that breaks a rule in `docs/architecture.md` needs a `needs-decision` issue
  first. Update `docs/architecture.md` in the same pull request as the code.
- `docs/features.md` describes the app for users. Update it when behaviour changes.
- `DESIGN.md` was retired on 2026-11-28. Its history is in git; do not recreate it.

Labels: `bug`, `enhancement`, `needs-decision`, `verify` (built, not yet checked in a
browser or on the build), `i18n`, `accessibility`, `documentation`, and the areas
`area:parser`, `area:list`, `area:plan`, `area:editor`, `area:import`, `area:auth`,
`area:offline`, `area:deploy`.

## Workflow

1. Start from an issue. Create one if the work has none.
2. Branch from `main`: `<type>/<issue>-<short-name>` (for example `fix/12-list-undo`).
3. Commit on the branch. Push and open a pull request with `Closes #<n>` only when the user
   asks. CI runs on the pull request. The user merges.
4. A pull request that changes behaviour says how it was checked (gate, browser, build).

## Layout

- `packages/core`: pure TypeScript domain code. See `packages/core/CLAUDE.md`.
- `apps/web`: the SvelteKit app. See `apps/web/CLAUDE.md`.
- `examples/en`, `examples/pt-PT`: synthetic recipes for dev. `examples/** -text` keeps the
  CRLF sample.
- `fixtures/corpus/`, `fixtures/pages/`: gitignored copies of real data, for tests that
  skip without them.
- `Dockerfile`, `compose.yaml`, `.github/`: the image and CI. See "Docker" below.
- `docs/deploy-pi.md`: the handoff for the Pi deploy.

Stack: npm workspaces, Node 26 (pinned in `.nvmrc`, `engines`, `engine-strict`).

## Dev

- `npm run dev` (English, `examples/en`) or `npm run dev:pt` (`examples/pt-PT`), from the
  root. `scripts/dev.mjs` sets `DISHDOWN_DATA_DIR`. The runtime default stays `./data`.
- **Dev writes go to the data folder.** For any check that writes notes, start the server
  with `DISHDOWN_DATA_DIR` set to a temp copy. Never write into `examples/` in a check.
- The build: `npm run build`, then `node apps/web/build`. Use it for the service worker,
  upload limits and offline checks.

## Source material

The repository is public, so local paths are placeholders in angle brackets.
`CLAUDE.local.md` (gitignored) maps each one to the real path. Read it before you use a
path. If it is missing, ask the user; never guess the live vault.

- **`<plugin-repo>`** (branch `merge/upstream-0.3.0`): the Obsidian plugin that core ports.
  Read-only: copy code from it, never edit, commit or push there.
- **`<plugin-memory>`**: that project's notes, as background. The relevant rules are already
  in `docs/architecture.md`.
- **`<scratch-vault>`**: test recipes, the source of `fixtures/corpus/`.
- **`<reference-blog>`**: a SvelteKit 2 project by the same user, for conventions only.
- **`<live-vault>`**: the user's real Obsidian vault. It has no git history. Never read
  recipes from it for tests and never write to it.

## Verification

Report all of these, not only the build:

- the typecheck of the source,
- a separate typecheck of the tests (in the plugin, the build did not typecheck `tests/`,
  and two real bugs passed a green build that way),
- the test run,
- for parser changes, the baseline numbers in `docs/architecture.md` "Test data".

The gate runs these: `pwsh ~/.claude/tools/gate.ps1`, as a background command. With no
arguments it runs `typecheck`, `typecheck-tests` and `test`; `parser` adds `baselines`;
`full` adds `baselines` and `build`. `.claude/gate.json` holds the commands. The baseline
numbers are in the log file the gate names. A "skip" in the baselines summary means
`fixtures/corpus/` is missing, not that they passed.

A UI change is also checked in Chrome against `npm run dev:pt` on a temp copy of the data,
with no hydration warnings. Offline and worker behaviour is checked against the build.

A measurement harness must call the shipped code, not reimplement it. In the plugin, a
harness with its own `---` split regex skipped all 26 CRLF recipes and reported numbers
over 41 files while claiming 67.

## Delegation

The general rules are in the user-level `~/.claude/CLAUDE.md` § Delegation. Specific here:

- **Decisions stay in the main session.** An agent builds only what an issue without
  `needs-decision` describes. Its spec names the issue and the `docs/architecture.md`
  section, and tells it to stop and report when it meets an open question.
- **Every agent prompt repeats the two path rules**: never read or write `<live-vault>`,
  and `<plugin-repo>` is read-only. Give the real paths from `CLAUDE.local.md`.
- **Stays in the main session:** the parser's locale and vocabulary rules, any writer that
  rewrites a note in place, the frontmatter format, auth, migrations, and anything that
  changes the baseline numbers.
- **Good work for an `implementer`:** a route or component from a ready issue, a store or
  endpoint with its spec file, a port of one plugin module with its tests. Give it the
  traps that apply from the area's `CLAUDE.md`.
- **A Workflow script sets a model for each agent:** Sonnet for build and port stages,
  Haiku for stages that only run the gate, the session model for the review.
- **`ui-verifier`** uses the browser tools against `npm run dev` or `dev:pt`. Give it the
  port and tell it not to stop a server it did not start.

## Traps that apply everywhere

- **CRLF.** 26 of the 71 corpus notes are CRLF. `.` never matches `\r`, and `$` without
  `/m` means end of input. Every parser and writer test has a CRLF fixture.
- **`lines.map(parseFn)`** passes the index as the second argument. Map with an explicit
  arrow.
- **Python heredocs in the Bash tool** turn `\d`, `\/` and `\u0000` into other characters.
  Use the Edit tool for regex and escaped text.

## Docker

- `Dockerfile`: the build stage runs on `$BUILDPLATFORM`. The runtime stage
  (`node:26-slim`) has only `apps/web/build` (with a two-line `package.json`),
  `hash-password.mjs`, `LICENSE` and `THIRD_PARTY_NOTICES`, and no `RUN` step.
  `.dockerignore` is an allowlist: keep `fixtures/` out of it.
- The image runs as `node` (uid 1000) with `SHUTDOWN_TIMEOUT=5`. On `sveltekit:shutdown`,
  `AppState.close()` runs. Without the timeout an open SSE stream keeps the server open
  until Docker's SIGKILL.
- `image.yml` runs after CI passes on `main` and pushes `:main` and `:sha-<short>`. A manual
  run with a version pushes `:<version>` and `:latest`, then creates the tag `v<version>`
  and the GitHub release with generated notes. The version must match `package.json`, and
  the tag must not exist. `ci.yml` never publishes.
- A release: a pull request sets the version (four files and the lock file, as #27); after
  the merge and CI, run `image.yml` by hand with that version.
  `.github/scripts/smoke-image.sh` checks each platform before the push.
- There is no Docker on the Windows machine: the image is checked only in CI.
- Trap: `docker/metadata-action` with `context: git` fails on the detached checkout of a
  `workflow_run`. The workflow reads the commit with `git rev-parse`.
- Trap (expected, not yet seen): with a published port, the container sees the Docker
  bridge gateway as the peer, not `127.0.0.1`. In `header` mode every process on the host
  then counts as the proxy.

## Git

The user's GitHub account is `ophionos`. Images go to `ghcr.io/ophionos/dishdown`. Commit,
push or open a pull request only when the user asks. Do not set up a workflow that
publishes a release on every tag without asking. The history before 2026-11-27 was
rewritten (`git filter-repo`), so older notes cite commit hashes that no longer exist.
