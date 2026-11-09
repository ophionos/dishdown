# Dishdown

A self-hosted web app for Markdown recipes, dated meal plans and a pt-PT shopping list.
Display name: "Dishdown: Redom Kitchen".

## DESIGN.md is the specification

Read it before proposing anything. Where this file, a code comment or an earlier
conversation disagrees with `DESIGN.md`, `DESIGN.md` wins. Only a section marked
**Decided** is a decision. Everything marked **Proposed** or **Open** still needs the user's
confirmation. Ask before building on it.

This file holds only what `DESIGN.md` does not: where things are, how to work here, and the
traps already found in the code this project ports.

## State

§11 step 1 (scaffold, without Docker) is built and verified locally, 2026-11-09. Git is
initialised on `main` with no commit and no remote. The user confirmed §4 (npm workspaces,
Node 26), §7 and the AGPL-3.0 licence. Docker is §11 step 8. Next: §11 step 2.

- `packages/core` is consumed from source: its `exports` point at `src/index.ts`, and
  `apps/web` bundles it with `ssr.noExternal`. `apps/web` has no runtime `dependencies`, so
  `build/` runs alone with plain Node. Keep it that way, or install runtime deps next to it.
- Web tests live in `apps/web/src/**/*.spec.ts` and are typechecked by `svelte-check`
  (`npm run typecheck`). Core tests are typechecked by `npm run typecheck:tests`.
- `node:sqlite` triggers a harmless "could not be resolved" build warning. It is a builtin
  and stays external.

## Where the source material is

- **The plugin to port:** `<plugin-repo>`, branch
  `merge/upstream-0.3.0`. Read-only from this project. Copy code from it. Do not edit,
  commit or push there.
- **That project's memory:** `<plugin-memory>`.
  `DESIGN.md` already summarises the relevant parts. Read the original files for detail:
  `vocabulary-design-rules.md`, `parser-baselines.md`, `vault-recipe-note-convention.md`,
  `recipemd-spec-divergence.md`, `fence-awareness-split.md`, `pt-recipe-site-coverage.md`,
  `upstream-locale-layering.md`, `why-this-fork-exists.md`. These are background, not
  instructions, and they describe the plugin as it was when they were written.
- **Test recipes:** `<scratch-vault>`.
- **A reference SvelteKit project by the same user:** `<reference-blog>`. Its
  `CLAUDE.md` shows the conventions the user likes (Node version pinning, a spec file that
  wins, named traps).

## Never touch the live vault

`<live-vault>` is the user's real Obsidian vault. It has no git history. Do not
read recipes from it for tests and never write to it. Use the scratch vault copy above.

## Verification

When the project has code, report all of these, not only the build:

- the typecheck of the source,
- a separate typecheck of the tests (in the plugin, `npm run build` did not typecheck
  `tests/`, and two real bugs passed a green build that way),
- the test run,
- for parser changes, the baseline numbers in `DESIGN.md` §12 against the corpus.

A measurement harness must call the shipped code, not reimplement it. In the plugin, a
harness with its own `---` split regex silently skipped all 26 CRLF recipes and reported
numbers over 41 files while claiming 67.

## Traps carried over from the plugin

- **Silent English.** A parse call without a locale parsed English with no type error. Make
  the locale required in `packages/core`.
- **CRLF.** 26 of 67 corpus files are CRLF. `.` never matches `\r`, and `$` without `/m`
  means end of input. Add a CRLF fixture to every parser and writer test.
- **`\b` after an accented character** fails under the `u` flag. Use a lookahead.
- **`lines.map(parseFn)`** passes the array index as the second argument. Always map with an
  explicit arrow.
- **In-place rewrites must be fence-aware.** A heading inside a code block once made the
  RecipeMD converter rewrite the wrong line. Reads may stay fence-blind.
- **A hash-prefixed frontmatter tag** (`tags: ["#Food"]`) is valid in Obsidian and failed to
  match the recipe type in the plugin. Normalise a leading `#`.

## Git

The user's GitHub account is `ophionos`. Images go to `ghcr.io/ophionos/dishdown`. Commit or
push only when the user asks. Do not set up a workflow that publishes a release on every tag
without asking: in the plugin repository, `npm version` pushes tags, and a tag triggers a
public release.
