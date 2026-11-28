# Dishdown

A self-hosted web app for Markdown recipes, dated meal plans and a multi-language shopping
list (English and European Portuguese so far).
Display name: "Dishdown: Redom Kitchen".

## DESIGN.md is the specification

Read it before proposing anything. Where this file, a code comment or an earlier
conversation disagrees with `DESIGN.md`, `DESIGN.md` wins. Only a section marked
**Decided** is a decision. Everything marked **Proposed** or **Open** still needs the user's
confirmation. Ask before building on it.

This file holds only what `DESIGN.md` does not: where things are, how to work here, and the
traps already found in the code this project ports.

## State

§11 step 1 (scaffold, without Docker) is built and verified locally, 2026-11-09. The
scaffold was committed on `main` as `dece111` (SvelteKit 2), then moved to SvelteKit 3 with
`npx sv migrate sveltekit-3`. There is no remote yet; it will be the public
`ophionos/dishdown`. The user confirmed §4 (npm workspaces,
Node 26), §7 and the AGPL-3.0 licence. Docker is §11 step 8.

§11 step 2 (parser port) is done and committed, 2026-11-09. Ported output matches the
plugin with 0 differences on all 677 corpus lines.

- `packages/core/src/parser/` is the plugin's `src/parser/` (d5c46b3). Its tests are in
  `packages/core/tests/parser/`. `rescaleIngredientLine` came over too
  (`src/recipe-export/`), because a parser test uses it. Only the settings and types that
  the parser reads are in `src/settings/` and `src/types.ts`.
- The locale is required on every parse entry point. `DEFAULT_SETTINGS` has no
  `recipeLocale`: spread it and add one.
- `src/frontmatter.ts` reads frontmatter from note text with the `yaml` package (core's
  only runtime dependency). It replaces Obsidian's metadata cache. `frontmatterTags`
  removes a leading `#`.
- `npm run baselines` runs `packages/core/tests/corpus/` (the parser baselines and,
  since step 6a, the note writer round trip) over `fixtures/corpus/` (gitignored, copied from the scratch vault). Without the folder it
  skips with a warning. The scratch vault now holds 71 files (26 CRLF), not 67. 70 of
  them give the 677 lines. The 71st uses `## Ingredientes`, which the plugin harness also
  skipped. The result matches the plugin: 510 / 376 / 0 cup / 0 q.b. / 364 keys.

§11 step 3 (read-only app) is done and committed (`1466c47`), 2026-11-09. It has the
recipe index, the gallery, the recipe page, scaling, timers and cook mode.

- Env: `DISHDOWN_DATA_DIR` (default `./data` from the working directory; recipes in
  `recipes/**/*.md`, images in `images/`) and `DISHDOWN_LOCALE` (default `en`;
  the household uses `pt-PT`). An unknown locale stops the server at startup.
- Dev: `npm run dev` (or `npm run dev:pt`) from the root. `scripts/dev.mjs` points
  `DISHDOWN_DATA_DIR` at `examples/en`, or `examples/pt-PT` when the locale is `pt-PT`
  (synthetic recipes; renamed from `examples/data` 2026-11-27; `examples/** -text` keeps the
  CRLF sample). The runtime default stays `./data`.
- Server side: `apps/web/src/lib/server/` (index, watcher, markdown-it rendering, slugs,
  images). The page data types are in `apps/web/src/lib/recipe-types.ts`.
- Client logic (pure, tested in `*.spec.ts`): `apps/web/src/lib/client/`.
  `timer-math.ts` (timer arithmetic and storage validation), `timers.svelte.ts` (the
  module-level tray store; localStorage key `dishdown.timers.v1`), `scale.ts` (`?scale=`
  and scaled lines through core's `formatScaledIngredient`), `duration-buttons.ts`
  (turns the server's `span.dd-duration` into buttons), `gallery-query.ts`.
  Components are in `apps/web/src/lib/components/`.
- Duration and gallery maths come from core: `packages/core/src/timer/` and
  `packages/core/src/gallery/`. Do not import `parseFrontmatter` (yaml) on the client.
- Client state from storage loads after mount (in `$effect`), never during render, or
  hydration breaks. A recipe page is keyed by slug, because a wikilink between recipes
  reuses the page component.
- URL updates without a load use `goto(url, { shallow: true, replace: true })`.
  `replaceState` is deprecated in SvelteKit 3 (a dev console warning). After a shallow
  change, `page.url` can keep the old URL: browser-only handlers read `location`.
  `afterNavigate` re-reads URL state for same-route links and skips shallow navigations.
  `hydration_mismatch` is logged only in dev, so check hydration with `npm run dev`.

§11 step 4a (shopping list, without the service worker) is done and committed
(`1f0845b`), 2026-11-09. Its client code was then checked in headless Chrome against
`npm run dev:pt`: the "Add to list" dialog, check-offs, live updates between two tabs,
grouping, and no hydration warnings.

- SQLite: `apps/web/src/lib/server/db.ts` opens `<data>/dishdown.db` with `node:sqlite`.
  The schema version is `PRAGMA user_version`. Add a migration to `MIGRATIONS`; never
  edit a shipped one. `npm run dev` creates the file in `examples/<locale>/` (gitignored).
  Specs pass `database: ':memory:'` to `startApp`, so they never write into
  `examples/`, and `AppState.close()` must run before a temp folder is removed
  (Windows keeps the file locked).
- The list is never stored. `grocery_contribution` holds one row per recipe line or
  manual item; core's `consolidateGrocery` derives the list on every read. A row in
  `grocery_check` means "checked". Do not go back to the plugin's model (quantities in a
  note, subtracted on removal): it deleted `sal q.b.` when one of two recipes went.
- Every change goes through `GroceryStore.apply(op, userId)` with a `ListOp`
  (`apps/web/src/lib/grocery-types.ts`). `check` sets a state and never toggles, so a
  replayed request is harmless (needed for the step 4b queue). `setRecipe` recomputes
  amounts from the index; never trust amounts from the client.
- API: `GET`/`POST /api/list`, SSE at `GET /api/list/events` (`lib/server/sse.ts`,
  keepalive comment every 25 s for proxies). Pages that show list data call
  `depends('dishdown:list')`; the client calls `invalidate('dishdown:list')`.
- `locals.userId` is set in `hooks.server.ts` (`handle`): the proxy's user in `header`
  mode, null in `none` and `basic` (step 7).
- Categories: `packages/core/src/grocery/`. `categorize(name, { locale })` needs a locale
  and throws for an unknown one. pt-PT names and keywords are in
  `category-dictionary-pt.ts`. Matching is whole-word on folded text (no accents, no
  hyphens), with plurals; never substring (`alecrim` matched "ale"). `npm run baselines`
  reports keys in "Outros" (7 of 364 since plain water moved there; the report lists
  their names) with a ratchet. A low count is not correctness:
  review the per-category list when you change the table.

§11 step 4b (service worker, offline cache, offline check-off queue) is done and
committed (`da29514`), 2026-11-09. Verified in headless Chrome against `node apps/web/build`
with the server stopped and restarted (the reliable way to go offline: CDP offline
emulation does not cover the worker's own requests).

- The worker is `apps/web/src/service-worker/index.ts`. SvelteKit 3 moved its imports:
  `self` from `$app/service-worker`, `immutable`/`assets` from `$app/manifest`, `version`
  from `$app/env` (`$service-worker` no longer exists). The folder has its own
  `tsconfig.json` (extends `$app/tsconfig/service-worker`, WebWorker lib) and is excluded
  from `apps/web/tsconfig.json`. `npm run typecheck` runs `tsc -p src/service-worker`
  after svelte-check. In dev, `immutable` is empty: test the worker on the build.
- Caches: `dishdown-shell-<version>` (cache-first), `dishdown-pages-<version>` (pages,
  `__data.json`, `GET /api/list`: network-first, saved copy after 4 s),
  `dishdown-images` (stale-while-revalidate, at most 300). After install, and when a
  page asks and the last pass is over 6 h old, it saves every page listed by
  `GET /api/offline-pages` with its `__data.json`.
- Cache keys drop `x-sveltekit-invalidated` (it changes per call). A `__data.json`
  answer is saved only when its last digit (the page node) is `1`: for a skipped node
  the client keeps its old data, so a skipped page node would show another page.
- After each accepted `POST /api/list` or `POST /api/plan`, the worker saves `/list`
  and `/plan` afresh, each with its `__data.json`. Without that, an offline reload
  shows the HTML from the first visit.
- Offline check-offs: `lib/client/list-queue.ts`. Every check-off goes into the queue
  (localStorage `dishdown.list.queue.v1`, last state per key) and the page shows the
  server list with the queue on top. The queue is sent on mount, on `online`, on the SSE
  `hello`, and before any other op. Only `check` is queued: `add` is not idempotent
  (autoincrement ids). Other ops offline show "You are offline".
- Trap: `x ??= (async () => { …; finally { x = null } })()` breaks when the task ends
  without an `await` (empty queue). The `finally` runs first, then `??=` stores the
  finished promise, and later calls never run. Use `singleFlight` (clears in a chained
  `.finally`).
- A change of the signed-in user clears the `dishdown-pages-*` caches and the queue
  (step 7, `lib/client/user-change.ts`).

§11 step 5 (dated meal plan, time windows, Redom) is done and committed (`cb5537d`),
2026-11-09. Checked in headless Chrome against `npm run dev:pt` (no hydration warnings) and
offline against the build.

- Dates are `YYYY-MM-DD` strings with UTC arithmetic: `packages/core/src/plan/`
  (`plan-dates.ts`, `time-window.ts` with `fitTimeWindow` and `redomFactor`). "Today"
  is the server's time zone on the server and the device's after mount: set `TZ` in
  Docker (step 8).
- Migration 2 in `db.ts`: `app_setting`, `meal_type`, `plan_window` (per date and meal
  type), `plan_entry` (a null date is the unscheduled queue; `leftovers_of` links a
  leftovers entry to its Redom meal) and `grocery_contribution.plan_entry_id`.
- `lib/server/plan-store.ts` applies a `PlanOp` (`lib/plan-types.ts`) in one
  transaction. It writes list rows through the GroceryStore helpers (`writeEntryRows`,
  `deleteEntryRows`, `pruneChecks`), which open no transaction of their own: SQLite
  transactions do not nest. After the commit it calls `grocery.notifyChanged()`.
- Plan rows on the list have `source_kind 'plan'`, one set per planned meal. Recipe-page
  ops (`setRecipe`, `removeRecipe`) filter on `source_kind = 'recipe'`, so they never
  touch plan rows. A leftovers entry adds no rows. When a meal on the list changes
  (scale, Redom), its rows are recomputed.
- Meal types are seeded once (`plan.mealTypesSeeded`): Almoço/Jantar for `pt-PT`, else
  Lunch/Dinner. The leftovers type is `plan.leftoversMealType`; without it, the type
  named Lunch/Almoço, else the first (**Decided** in `DESIGN.md`).
- API: `GET`/`POST /api/plan?week=` (answers with that week), SSE at
  `GET /api/plan/events`. The page calls `depends('dishdown:plan')`. Plan changes need
  a connection; nothing is queued offline.

§11 step 6a (cook history and the frontmatter writer) is done and committed, 2026-11-09.
Checked in headless Chrome against `npm run dev:pt` on a temp copy of
the data, and offline against the build.

- **Dev writes go to the data folder.** `npm run dev` points at the committed
  `examples/en` (`dev:pt`: `examples/pt-PT`). For any check that writes notes, start it
  with `DISHDOWN_DATA_DIR` set to a temp copy. Server specs copy `examples/pt-PT` to a
  temp folder too; no spec uses `examples/en`.
- `packages/core/src/note-write/frontmatter-write.ts`: `setFrontmatterKeys(text,
  edits)` replaces only the lines of the keys it changes and appends new keys at the
  end of the block. The body is never touched. It reads the result back and throws
  `FrontmatterWriteError` when a key does not read back as given. Do not re-serialise
  the whole block: `yaml` changes 2 of 71 corpus blocks (`type: ` loses its space).
- Trap: a regex over lines that keep their `\n` must match the line break
  explicitly. `$` without `/m` matches only at the end of the string, so `tags:\n`
  was not seen as a key.
- `packages/core/src/cook-history/`: entries `{ id, date, note, photo?, by? }`, newest
  first. Each write also sets `lastMade` and the cooked count; the count goes to the
  alias the note already uses. With no entries, the three keys are removed, so add and
  remove gives back the original bytes. The plugin's generated `## Cook History` body
  section is left alone.
- Server: `lib/server/cook-history-store.ts` (one write per note at a time, read and
  write in one call, then `index.sync()` before it answers). `FsRecipeStore.write` is
  atomic: a temp file whose name starts with "." (skipped by the index), then rename.
- API: `POST /api/recipes/[slug]/history` (a `HistoryOp`, `lib/history-types.ts`) and
  `POST /api/photos` (the raw image body, not a form; checked by its first bytes; a
  server-made name in `images/cooked/`). adapter-node's `BODY_SIZE_LIMIT` is 512K by
  default, so the page resizes photos (`lib/client/photo-resize.ts`). The dev server
  has no body limit: test large uploads on the build.
- A photo file that an edit or delete leaves without an entry is deleted after the
  write and sync, unless another note refers to it. Only names that match
  `PHOTO_PATH` are deleted. A file from an upload whose history save failed stays.
- When frontmatter history exists, `buildRecipeView` drops the plugin's
  `## Cook History` body section from the page (`isPluginHistoryHeading`). The file
  keeps it.
- The recipe page load calls `depends('dishdown:recipe')`. The worker saves the
  recipe page and its `__data.json` again after a history POST.

§11 step 6b (suggester) is done and committed, 2026-11-09. Checked in headless Chrome against
`npm run dev:pt` on a temp copy of the data, and offline against the build.

- Core: `packages/core/src/suggester/` is the plugin's `src/suggester/` without
  Obsidian (`suggestRecipes` takes plain candidates; `migrate-mode-fields` did not come
  over). `discovery/field-discovery.ts` (`discoverFieldTypes`) infers field types from
  the index's frontmatter.
- **Dates score as day numbers (later = higher).** The plugin used "days since today",
  which inverted every date rule. **Decided** in `DESIGN.md` §11 step 6.
- Rule fields read the raw frontmatter key (`lastMade`, `favorite`, `cookedCount`), as
  in the plugin. The info tokens resolve aliases; the scores do not.
- Server: migration 3 (`suggester_mode`, filters and rules as JSON) and
  `lib/server/suggest-store.ts`, which seeds the built-in modes once
  (`suggester.modesSeeded`). `GET /api/suggest?date=&mealTypeId=&mode=&limit=`
  answers `SuggestData` (`lib/suggest-types.ts`). Not cached by the worker.
- UI: `lib/components/SuggestPanel.svelte`, opened by "Suggest" in the `/plan` add
  form. The chosen mode is in localStorage `dishdown.suggest.mode.v1`.
- Dev trap: after a server module reloads, `instanceof SuggestError` (and
  `PlanOpError`) can fail against the cached app state and answer 500. Restart the
  dev server before you trust an error status.
- Mode editor (6b follow-up, 2026-11-09): `/settings` (`routes/settings/`) with
  `lib/components/ModeEditor.svelte`. `GET`/`POST /api/suggest/modes` take a `ModeOp`
  and answer `ModesData` (`lib/suggest-types.ts`; `parseModeOp` validates the value
  shape per operator). Draft rows keep input text and become filters only on save
  (`lib/client/mode-draft.ts`): an empty number box is an error, not 0. Built-in
  modes can be reset, never deleted. The page calls `depends('dishdown:settings')`.

§11 step 6c (structured editor, Markdown editor, rename, New recipe) is done and committed,
2026-11-09. Checked in headless Chrome against `npm run dev:pt` on a temp copy of the data,
and offline against the build.

- Core: `packages/core/src/recipe-edit/` is the plugin's editor without Obsidian, plus
  RecipeMD sections, fence-aware location and per-line line endings. `importer/` has the
  plugin's note template (`buildRecipeNote`), `titleToFilename` and the group textarea
  helpers. `npm run baselines` also runs `tests/corpus/editor.test.ts`: an unchanged
  save of every section of every corpus note must give the same bytes.
- **A section edit is checked against its snapshot.** `applySectionEdits` locates every
  section again in the current file and answers `conflict` when a changed section's text
  differs from the snapshot, or the section is not eligible (only list items, blank lines
  and deeper headings; numbered and bulleted items mixed is not eligible: a Quiche note
  lost its tips that way). Frontmatter fields go through `setFrontmatterKeys` with
  `fieldEditKeyChanges`.
- Server: `lib/server/recipe-edit-store.ts`. `NoteLocks` (`note-locks.ts`) is one
  per-note queue shared with the cook history; `serialAll` locks the old and new path of
  a rename in sorted order. The Markdown save checks the SHA-256 of the whole file
  (`base`). A rename checks the new name before it writes anything, then `link` +
  `unlink` (case-only: `rename`), then rewrites `recipe_path`/`recipe_title` in
  `plan_entry` and `grocery_contribution` in one transaction. A create writes a temp
  file and `link`s it, so it never overwrites a note. `checkRecipePath` guards every path
  from a client.
- API: `POST /api/recipes/[slug]` (`EditOp`, answers `{ slug }`, new after a rename) and
  `POST /api/recipes` (`CreateRequest`, 201). Only `CONFLICT_MESSAGE`
  (`lib/recipe-edit-types.ts`) means "reload"; another 409 (a taken name) does not.
- Pages: `/recipes/[slug]/edit` and `/new` (not `/recipes/new`: it would hide the slug
  `new`). Form logic is in `lib/client/edit-form.ts`. CodeMirror is
  `lib/client/codemirror.ts`, imported only dynamically by `MarkdownEditor.svelte`; the
  build puts it in one chunk (about 600 KB) that only the edit page requests.
- Trap: a writable `$derived` holds a plain object. `bind:value={form.x}` on it changes
  nothing reactive, so `dirty` never updated. Use `$state` for a form that inputs bind
  into, and reset it by hand.
- Trap: Python heredocs in the Bash tool turn `\d`, `\/` and `\u0000` into other
  characters. Use the Edit tool for regex and escaped text.
- The service worker never saves `/new` and `*/edit` (a saved form would edit an old
  note); offline they show "You are offline" (503 on `+error.svelte`). After a POST to
  `/api/recipes*` it saves `/` and the recipe page again; after a rename it deletes the
  old slug's pages and saves `/list` and `/plan` again.

§11 step 6d (import from a URL and pasted text) is done and committed, 2026-11-09. Checked
in headless Chrome against `npm run dev:pt` on a temp copy of the data (a real Pingo Doce
import, image saved), and offline against the build.

- Core: `packages/core/src/importer/` has the plugin's text parser, social meta and
  platform detection, nutrient and ISO duration parsing, and the new `schema-recipe.ts`
  (`findSchemaRecipe`, `schemaRecipeToExtracted`). Core has no `URL` global: hosts are
  read with a pattern.
- Server: `lib/server/import/`. `safe-fetch.ts` (`fetchPublic`) is the only way import
  reaches the network: http/https only, a guarded `lookup` that refuses a name when
  any of its addresses is private, a check of IP-literal hosts (Node skips `lookup` for
  them), manual redirects (each one checked again), 15 s, and 5 MB after
  decompression. `html-recipe.ts` reads JSON-LD, then microdata, with `cheerio/slim`
  (a devDependency, bundled). `import-service.ts` maps and fits the result
  (`fitExtracted`) and saves the image (`saveImportedImage`).
- Trap: `BlockList` matches plain IPv4 against an IPv6 rule for `::ffff:0:0/96`. The
  mapped range is a separate list, checked only for IPv6 text.
- Trap: `res.pipe(gunzip)` does not pass an abort of `res` on. A stalled gzip body then
  waits for ever. Use `stream.pipeline`.
- Specs cannot import from loopback, by design. `startApp({ fetcher })` and the
  `isBlocked` option of `fetchPublic` replace the network in specs. A real-site import
  is checked only in the browser check.
- API: `POST /api/import` (`ImportRequest` in `lib/import-types.ts`) answers
  `{ recipe, warning }` and writes nothing. `CreateRequest` gained `sourceUrl`, `image`
  (http(s) only, downloaded at create) and the four nutrition numbers. `create` checks
  that the name is free before the download.
- Page: `/new` keeps its fields in one `$state` object (`lib/client/import-form.ts`).
  `postOp` takes a time limit; import and a create with an image use 45 s, because the
  server's fetch alone can take 15 s.
- Text fallback (**Decided** after the bug bash): a page without schema.org data goes
  through `pageMainText` (`main`, else `article`, else the body, without scripts, nav,
  header, footer, forms) and the pasted-text parser. It is used only when it finds
  ingredients or steps, always with a warning; the image is the page's `og:image`. On
  real PT sites the counts include page noise: per-site rules run before this fallback.

Renames outside Dishdown (**Decided** after the bug bash), 2026-11-09:

- `lib/server/recipe-relink.ts` (`RecipeRelinker`). Migration 4 adds `recipe_ref`
  (path, SHA-256) for every note that the plan or the list refers to. The index keeps
  `IndexedRecipe.hash`; `SyncResult.removedHashes` has the hash of each removed note;
  `index.onSynced` runs the relinker after each sync (and once at startup).
- A missing referred note moves to a new path only when exactly one unreferred note has
  its saved hash, and only one missing note has that hash. A copy or an edit is not
  followed. Rows in `plan_entry` and `grocery_contribution` get the new path and title.
- A spec that needs a missing note must move it out of `recipes/` (or change it): a
  plain rename inside the folder is now followed.

Per-site import rules and §11 step 6e (share links) are done, 2026-11-19. Checked in
Chrome against `npm run dev:pt` and the build, each on a temp copy of the data.

- `lib/server/import/site-rules.ts`: one rule per host (the host or a subdomain, never a
  substring), for pescanova, EasySlim, DGS, Dieta 3 Passos and Milaneza. Only pescanova
  runs before the schema.org reader; all run before the text fallback. A rule is found by
  the address given or the final one after redirects. EasySlim moved to
  `nutricaoeasyslim.com` (the old host answers 301): both hosts are in the table.
  Hand-made pages are in `lib/server/import/fixtures/`; saved real pages are in the root
  `fixtures/pages/` (gitignored), tested only when present.
- Share links: migration 5 (`share_link`), `lib/server/share-store.ts`,
  `lib/share-types.ts` (`isSharePath`: the public paths that step 7's auth must let
  through), `POST`/`GET /api/shares`, the page `/s/[token]` and its images at
  `/s/[token]/images/[...path]` (only paths the shared view refers to).
- A rename rewrites `share_link` with the plan and list tables, in Dishdown
  (`recipe-edit-store.ts`) and outside it (`recipe-relink.ts`). A new table that holds
  `recipe_path` must be added to both.
- The layout registers the service worker itself (`serviceWorker.register: false` in
  `vite.config.ts`) and skips it, the manifest and the nav on `/s/`. The worker never
  handles `/s/`. Shared images are `private, no-cache`, so a revoked link stops at once.
- `hooks.server.ts` sets `no-referrer`, `noindex` and `no-store` on `/s/`.

File import (schema.org JSON and Mealie exports) is built, 2026-11-19. Checked in Chrome
against `npm run dev:pt` on a temp copy of the data (a Mealie zip with its image, a
schema.org file, an array with a taken name, a full backup, bad files, "Review in the
form"). The offline behaviour of `/import` was not checked in a browser.

- Core: `packages/core/src/importer/file-import/` is the plugin's `file-import/` without
  Obsidian and without recipe-scrapers. `detectFormat` (Mealie first), `groupIntoUnits`
  and `expandRecipes` (arrays, `@graph`, one zip image per folder), `mealieToExtracted`,
  `schemaOrgToExtracted` (core's `findSchemaRecipe` + `schemaRecipeToExtracted`, no
  synthetic HTML) and `convertUnit`. `expandZip` takes already-unzipped entries and
  refuses `database.json`. The unzip call (`fflate`, a devDependency, bundled) is client
  code. Core declares `TextDecoder` locally (no DOM lib there).
- Server: `POST /api/images?title=` (raw body, sniffed, at most `MAX_PHOTO_BYTES`) saves
  into `images/imported/<slug>-<hex>.<ext>` (`UPLOAD_PATH`, `lib/recipe-edit-types.ts`).
  `CreateRequest.image` takes that path as well as an http(s) URL, and
  `ifTaken: 'number'` picks the first free `Name (n)` (to 99, then 409) under the
  note lock on the base name. `create` answers `{ slug, title }`. A failed create deletes
  its upload unless an indexed note's `heroValue` is that path.
- Client: `lib/client/file-import.ts` (`readPickedFiles`, `prepareImport`, `runImport`;
  `fetch` and the resizer are injected) and `import-handoff.ts` (sessionStorage key
  `dishdown.import.handoff.v1`, read and removed by `/new` after mount, inside
  `untrack`). Page: `/import`. The worker never saves it (`isEditorPage`).
- A bundled image that fails to resize or upload gives a warning, and the recipe imports
  without it. "Review in the form" uploads the image first; if the user then abandons
  the form, the upload stays in `images/imported/` (no cleanup).

§11 step 7 (auth: `basic` and `header`) is built, 2026-11-20. Checked with curl against
the build in both modes, and in Chrome through a test proxy for the user change.

- `lib/server/auth.ts`: `parseAuthConfig` (a bad setting is a `ConfigError` at startup),
  scrypt hashes (`hashPassword`, `parsePasswordHash`, `verifyPassword`),
  `parseTrustedProxies`, `isPublicPath` (`/s/...` and `/health`), `peerAddress` and
  `Authenticator`. `AppState.auth` holds it; `handle` in `hooks.server.ts` is the only
  caller. A new mode is one branch in `Authenticator.check`.
- **The peer address is the Node socket** (`event.platform.req.socket`). Never use
  `getClientAddress()` in production: adapter-node answers it from `ADDRESS_HEADER`,
  which a client can send. It is the fallback only in vite dev (no `platform`).
- Trusted proxies: IPv4 and IPv6 rules are in separate `BlockList`s, and a peer written
  `::ffff:a.b.c.d` is read as IPv4 (the BlockList trap above).
- `basic`: one shared password, any user name, no user id. A verified `Authorization`
  value is kept by its SHA-256 (at most 64), so scrypt runs once per value. A wrong
  password answers 401 after 1 s; there is no lockout.
- `apps/web/scripts/hash-password.mjs` (`npm run hash-password`) makes the same format
  as `hashPassword` without app imports; a spec runs it and checks the result. Trap:
  curl on Windows does not send `-u` as UTF-8. Test non-ASCII passwords with a header
  built in Node.
- `routes/+layout.server.ts` returns `userId`. The layout calls `noteUser` while it
  starts (not in `$effect`), because the list page sends the queue when it mounts. A
  share page skips it. Saved user: localStorage `dishdown.user.v1`.
- Build assets and `static/` are served by adapter-node before `handle`, so they never
  need a login. In vite dev they never reach the hook either.

Bug bash of steps 3 to 7, 2026-11-27 (code review, and a partial Chrome walkthrough
against `npm run dev:pt` on a temp copy with the corpus).

- Units have a display plural: `packages/core/src/parser/locales/unit-plurals.ts`
  (spelled out per locale over an English base; abbreviations have none).
  `formatScaledIngredient` and `scaledAmountText` take a required `locale`;
  `formatGroceryAmount` uses it too. The canonical unit stays the grocery key.
- `formatQuantity` never shows `2/2` or `0/2` (1.97 gave "1 2/2").
- Request ids (migration 6, `op_request`, `lib/server/op-request.ts`,
  `lib/request-id.ts`): list `add`, plan `addEntry` and `addMealType` carry an optional
  `requestId`; `claimRequest` runs first in the op's transaction, so a refused op frees
  its id. A cook history `add` carries the entry `id` from the client instead. The
  client keeps one id per action until the server answers (`lib/client/retry-key.ts`);
  a status 0 (no answer, which includes a timeout) keeps it for the retry.
- Live pages show `newestOf(load data, last POST answer)` (`lib/client/newest.ts`), not
  a writable `$derived`: a load started by SSE can finish after the POST and carry an
  older revision. Revisions start at the server clock, so they compare across restarts.
- The worker saves `/plan?week=` for this and next week (device date). A saved copy
  never answers for another week (`searchSelectsData`); `dataPath` keeps the query.
- Plan dates are years 1900 to 2199 (`isPlanDate`). One scale range, 0.1 to 20, in
  `lib/scale-range.ts`, for the recipe page, the plan and the list.
- `/new` time fields read durations (`minutesFromText` in `lib/recipe-edit-types.ts`,
  "1h30" is 90) and refuse text that is not one. The edit page's time fields do not yet.
- The timer tray remembers collapsed (localStorage `dishdown.timers.collapsed.v1`).
- The edit page's time fields go through `minutesFromText` too: `parseFields` writes a
  changed time as minutes and refuses text that is not a duration. A value the note
  already holds is not checked. The read side (core `toNumber`) still reads "1h30" in a
  hand-written note as 1.
- Trap: `bind:value` on `<input type="number">` stores a number (null when empty), not
  text, whatever the type says. `mode-draft.ts` reads every value through `text()`; the
  `.trim()` on a number threw before the POST, so a filter never saved.
- `/plan` add form: Escape closes the suggestions, then the form; focus goes back to
  the button that opened it.
- English qualifiers (2026-11-27): `packages/core/src/parser/locales/en-qualifiers.ts`,
  used by `compileQualifierTable("en")` only. Plain water is in "Other"/"Outros". The
  list's "from" line names each recipe once (`lib/client/list-sources.ts`).
- Open, need a decision: "6 ovos + 2 gemas" scales only the first amount (a parser
  rule; changes §12); no undo for removals on `/list`;
  the read of duration text in notes. Not yet walked through in a browser: offline plan
  weeks on the build, "Not at home" on `/plan`.

§11 step 7b, first part (top bar, list mode, themes) is done, 2026-11-27. Checked in
Chrome against `npm run dev:pt` on a temp copy of the data. The theme on pages from the
worker cache was not checked on the build. Translations (the rest of 7b) are next.

- Top bar items use `--control-radius` and `--control-h-s`. Pills (999px) are only
  for chips, tags and badges.
- List mode: `lib/client/recipe-view-mode.ts` (localStorage `dishdown.recipes.view.v1`).
  SSR renders the grid; the stored mode applies after mount. The row cells are always
  rendered, also when empty, so the columns line up.
- Themes: `lib/theme.ts` (cookie `dishdown-theme`, `parseTheme`) and
  `lib/client/theme.svelte.ts` (`applyTheme`). `handle` puts the theme into
  `%dishdown.theme%` in `app.html` with `transformPageChunk`. An inline script in
  `app.html` reads the cookie again before paint, for pages from the worker cache.
- Colour tokens in `app.css` are `light-dark()` values; `color-scheme` picks the side
  per `data-theme`. AMOLED and eInk override tokens. In eInk `--accent-soft` is white:
  a "current" or "selected" state needs another mark (see the nav in `+layout.svelte`).
  Do not add a `prefers-color-scheme` media query: it ignores a forced theme.

UI translations, phases A and B, are done, 2026-11-27. Checked in Chrome against
`npm run dev:pt` (pt-PT SSR on every page, the switch on `/settings`, no hydration
warnings). Phase C (server error text, `grocery-client.ts`, `photo-resize.ts`, the
worker's offline page) is next.

- `lib/i18n/`: `languages.ts` (cookie `dishdown-language`), `messages/en.ts` (the
  source of truth; its header has the rules), `pt-PT.ts`, and per-area files
  `en-<area>.ts` / `pt-PT-<area>.ts` spread into them. `t()` and `currentLanguage()`
  from `use.svelte.ts`.
- On the server, `t()` reads only `page.data.language`: module state is shared by
  every request. The browser override is set by `applyLanguage` after a choice, and
  by `syncLanguageFromCookie` after mount (for pages from the worker cache).
- `DISHDOWN_LANGUAGE` is the server default (unknown value: startup error). It is
  separate from `DISHDOWN_LOCALE`: recipe text, tags, meal type names, grocery
  categories and core's units stay in the note's or the locale's language.
- Never cache `t()` at the top of a script. A loop variable named `t` shadows it.

UI translations, phase C (error text), is done, 2026-11-27. Checked offline in Chrome
against `node apps/web/build`: a cached pt-PT page switches to the cookie's language and
theme after mount, and the worker's offline page follows the language cookie.

- The server never translates. An error a user can see has a `code` (and `params`)
  next to its English `message`: `lib/error-codes.ts` (`ERROR_CODES`, `CodedError`,
  `errorProps` for `error(status, message, props)`, `parseErrorBody`). The page shows
  `errorText(lang, e)` (`lib/client/error-text.ts`). A new code needs a text in every
  `messages/*-errors.ts` (a missing one is a type error).
- Only the code `conflict` means "reload" on the edit page; a taken name is `nameTaken`.
- `ImportResponse.warning` is `{ message, code, params? }`, not a string.
- Still English: `recipe.warnings` from the server, core's file-import reasons, the
  `detail` text inside some codes, and the auth answers (401/403).

§11 step 8 (Docker) is done, 2026-11-27. The repository is public on GitHub
(`ophionos/dishdown`), and `image.yml` pushed `ghcr.io/ophionos/dishdown:main` (public, no
login) for amd64 and arm64. The smoke test passed on both: Node 26.13.1, SQLite 3.54.1, no
`ExperimentalWarning`, `docker stop` in 5 s with exit code 0. There is no Docker on the
Windows machine: the image is checked only in CI. No release tag exists yet. The Pi deploy
is a later session: `docs/deploy-pi.md` is its handoff.

- The history was rewritten before the first push (`git filter-repo`), to replace local
  paths and household details with placeholders. Commit hashes before 2026-11-27 differ
  from the ones in older notes.
- Trap: `docker/metadata-action` with `context: git` fails on the detached checkout of a
  `workflow_run` ("Cannot infer ref from detached HEAD"). The workflow reads the commit
  with `git rev-parse`.

- `Dockerfile`: the build stage runs on `$BUILDPLATFORM`; the runtime stage
  (`node:26-slim`) has only `apps/web/build` (with a two-line `package.json` for ES
  modules), `hash-password.mjs`, `LICENSE` and `THIRD_PARTY_NOTICES`, and no `RUN` step.
  `.dockerignore` is an allowlist: keep `fixtures/` out of it.
- The image runs as `node` (uid 1000) with `SHUTDOWN_TIMEOUT=5`. adapter-node emits
  `sveltekit:shutdown` after SIGTERM once the HTTP server has closed; `getApp()` then
  calls `AppState.close()` (`closeOnShutdown`). Without the timeout an open SSE stream
  keeps the server open until Docker's SIGKILL.
- `.github/workflows/image.yml` runs after CI passes on `main` (`workflow_run`) and
  pushes `:main` and `:sha-<short>`; a manual run from `main` with a version pushes
  `:<version>` and `:latest`. `ci.yml` never publishes. Before the push,
  `.github/scripts/smoke-image.sh` checks each platform (arm64 through QEMU): uid,
  SQLite version, time zone data, `/health`, no `ExperimentalWarning`, the
  `HEALTHCHECK` command, and exit code 0 from `docker stop` with an SSE stream open.
- `compose.yaml` is the Pi's setup: `127.0.0.1:3000`, `./data:/data`, `TZ`, pt-PT,
  `mem_limit: 256m`, `--max-old-space-size=160`, no auth.
- Trap (expected from Docker's userland proxy, not yet seen on a Docker host): with a
  published port, the container sees the Docker bridge gateway as the peer, not
  `127.0.0.1`. In `header` mode every process on the host then counts as the proxy.

UX passes 1 and 2 and §11 step 7c are done, 2026-11-28. Checked in Chrome against
`npm run dev:pt` on a temp copy of the data, at 320 to 1600 px wide and 844×390. The
worker's handling of a delete was not checked on the build.

- Viewport checks: same-origin iframes of a given size injected into one tab (through
  the browser JS tool), then a screenshot or a measure of `scrollWidth - clientWidth`.
  The dev server reloads open tabs while the gate runs `svelte-kit sync`: measure after
  the gate.
- `/plan` starts at today (`data.today` from the server, `todayPlanDate()` after mount);
  the past days of this week fold into one `<details>`. Its add field is
  `lib/components/RecipeCombobox.svelte` (`lib/client/recipe-match.ts`: accent-folded,
  every word must match).
- Built-in suggester modes show a translated name only while the stored name is the
  shipped one (`lib/client/mode-name.ts`).
- Suggestion info lines: core's `buildInfoFacts` sends data (`InfoFact`);
  `lib/client/suggest-facts.ts` phrases it. `buildInfoTokens` stays as the English
  text. "Never cooked" is dropped next to "Never made".
- `lib/components/FilePicker.svelte` replaces the browser's file input (its text is in
  the browser's language). `droppable` takes dropped files (`/import`).
- Share links have a "Send" button only where `navigator.share` exists (after mount).
- Layout: the brand name hides below 34rem only when the top menu is there; below
  34rem the menu is a bottom bar (`nav.app-nav`) and `--nav-space` (set with
  `:root:has(nav.app-nav)`) lifts the timer tray, `main`'s padding and the editor's
  save bar. A new fixed or sticky bottom element must add `--nav-space` too.
- The recipe page has two columns from 48rem. The recipes list view is a subgrid, so
  the columns take their content's width.
- Timer tray: one row per timer; reset shows only for a paused or done timer, and
  "done" is screen reader text.
- Pantry (§11 step 7c): `packages/core/src/grocery/pantry.ts` (`isPantryLine`,
  `pantryKeys`; per-locale table, throws for an unknown locale). Only the "Add to list"
  dialog uses it.
- Delete (§11 step 7c): `EditOp` `{ op: 'delete', base }` answers `DeleteResult`
  (`slug: null`). `RecipeStore.trash` moves the note to `<data>/trash/<stamp>/<path>`
  with `link` + `unlink`. The worker drops the recipe's saved pages on `slug: null`.

- Stack: `@sveltejs/kit` 3, `adapter-node` 6, Svelte 5, Vite 8, Vitest 5, TypeScript 6.
  TypeScript 7 is blocked by peer ranges: kit 3 accepts `^6.0.0` and svelte-check accepts
  `^5 || ^6`. Recheck with `npm view <pkg> peerDependencies` before you raise it.
- Kit config is the options object of `sveltekit()` in `apps/web/vite.config.ts`.
  SvelteKit 3 does not support `svelte.config.js`.
- `apps/web/tsconfig.json` extends `$app/tsconfig`. `svelte-kit sync` (the `prepare`
  script, and the start of `npm run typecheck`) writes that package into
  `apps/web/node_modules/$app`. `npm install` and `npm ci` run `prepare`, so it exists
  after every install. Do not commit it and do not create it by hand.
- Import app code with `#lib/...` (the `imports` map in `apps/web/package.json`) and a file
  extension. `$lib` no longer exists.
- `packages/core` is consumed from source: its `exports` point at `src/index.ts`.
  `adapter-node` 6 bundles every package that is not in `dependencies` into the server
  build. An explicit `ssr.noExternal: ['@dishdown/core']` guards core in case it is ever
  moved into `dependencies`. `apps/web` has no runtime `dependencies`,
  so `build/` runs alone with plain Node. Keep it that way, or install runtime deps next
  to it.
- `adapter-node` 6 removed the `ORIGIN` environment variable. Set the public origin with
  `paths.origin` in `sveltekit()` when the app runs behind a proxy.
- Web tests live in `apps/web/src/**/*.spec.ts` and are typechecked by `svelte-check`
  (`npm run typecheck`). Core tests are typechecked by `npm run typecheck:tests`.

## Where the source material is

The repository is public, so local paths are placeholders in angle brackets
(`<plugin-repo>`, `<live-vault>`, ...). `CLAUDE.local.md` (gitignored, per machine) maps
each one to the real path. Read it before you use a path below. If it is missing, ask the
user for the paths; never guess the live vault.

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

The gate script runs these: `pwsh ~/.claude/tools/gate.ps1`, as a background command. With no
arguments it runs `typecheck`, `typecheck-tests` and `test`; `parser` adds `baselines`; `full`
adds `baselines` and `build`. `.claude/gate.json` holds the commands. The script reports
whether the baselines ran; the §12 numbers themselves are in the log file it names, and a
"skip" in the baselines summary means `fixtures/corpus/` is missing, not that they passed.

A measurement harness must call the shipped code, not reimplement it. In the plugin, a
harness with its own `---` split regex silently skipped all 26 CRLF recipes and reported
numbers over 41 files while claiming 67.

## Delegation

The general rules are in the user-level `~/.claude/CLAUDE.md` § Delegation. What is specific here:

- **`DESIGN.md` decisions stay in the main session.** An agent builds only what a **Decided**
  section says. The spec names the section (`DESIGN.md` §n) and tells the agent to stop and
  report when it needs something that is **Proposed** or **Open**.
- **Every agent prompt repeats the two path rules**, because an agent does not see this
  conversation: never read or write `<live-vault>`, and
  `<plugin-repo>` is read-only.
- **Stays in the main session:** the parser's locale and vocabulary rules, any writer that
  rewrites a note in place, the frontmatter format, and anything that changes the §12 baseline
  numbers. Those need the Traps list below and the corpus numbers in view.
- **Good work for an `implementer`:** a route or component from a Decided section, a store or
  endpoint with its spec file, a port of one plugin module with its tests. Give it the traps
  that apply (CRLF fixtures, explicit arrows in `map`, the locale argument).
- **A Workflow script sets a model for each agent:** Sonnet for build and port stages, Haiku for
  stages that only run the gate, the session model for the spec-compliance review. The step 1
  to 3 scripts set none, so every agent ran on the session model.
- **`ui-verifier`** uses the browser tools against `npm run dev` (or `dev:pt` for the pt-PT
  list). Give it the port and tell it not to stop a server it did not start.

## Traps carried over from the plugin

- **Silent English.** A parse call without a locale parsed English with no type error. Make
  the locale required in `packages/core`.
- **CRLF.** 26 of 71 corpus files are CRLF. `.` never matches `\r`, and `$` without `/m`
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
