# apps/web

The SvelteKit app: `@sveltejs/kit` 3, `adapter-node` 6, Svelte 5, Vite 8, Vitest 5,
TypeScript 7. The rules this code must keep are in `docs/architecture.md`.

## SvelteKit 3 specifics

- Kit config is the options object of `sveltekit()` in `vite.config.ts`. SvelteKit 3 does
  not support `svelte.config.js`.
- `tsconfig.json` extends `$app/tsconfig`. `svelte-kit sync` (the `prepare` script, and the
  start of `npm run typecheck`) writes it into `node_modules/$app`. Do not commit it or
  create it by hand.
- Import app code with `#lib/...` and a file extension (the `imports` map in
  `package.json`). `$lib` no longer exists.
- `adapter-node` 6 bundles every package that is not in `dependencies`.
  `ssr.noExternal: ['@dishdown/core']` guards core. Keep `dependencies` empty.
- `adapter-node` 6 removed `ORIGIN`. Set the public origin with `paths.origin`.
- `replaceState` is deprecated. URL updates without a load use
  `goto(url, { shallow: true, replace: true })`. After a shallow change, `page.url` can
  keep the old URL: browser-only handlers read `location`. `afterNavigate` re-reads URL
  state for same-route links and skips shallow navigations.
- TypeScript 7 (#244) checks `.svelte` files through `@sveltejs/ts-content-mapper`, set in
  `tsconfig.json` (`contentMappers`). `svelte-check` calls this support experimental.
- Give each export of a route file or `hooks.server.ts` an explicit type (`export const load:
  PageServerLoad = …`). TypeScript 7 does not add one: without it, `params` and the like are
  not checked.
- No `{@const}`, `class:` or `use:` (deprecated in Svelte 5.63): write `{const x = $derived(…)}`,
  `class={["a", { b: cond }]}` and `{@attach fn}`. Such a `class` is rewritten as a whole when a
  value in it changes, so code outside the template marks an element with a `data-` attribute,
  not with `classList`.
- `domhandler` stays at the major that `cheerio` depends on (5 for `cheerio` 1.2).

## Map

| Path | What |
| --- | --- |
| `src/hooks.server.ts` | `handle`: auth, theme and language into `app.html`, headers for `/s/` |
| `src/lib/server/` | Server only: `app-state.ts`, `config.ts`, `db.ts`, the stores, `recipe-index.ts`, `sse.ts`, `auth.ts`, `import/` |
| `src/lib/*-types.ts` | Types and ops shared by server and client (`ListOp`, `PlanOp`, `EditOp`, `ModeOp`, `HistoryOp`, ...) |
| `src/lib/client/` | Pure client logic, tested in `*.spec.ts` |
| `src/lib/components/` | Svelte components |
| `src/lib/i18n/` | UI text |
| `src/lib/styles/` | `app.css` (tokens, themes), shared form CSS |
| `src/service-worker/` | The worker, with its own `tsconfig.json` |
| `scripts/` | `dev.mjs`, `hash-password.mjs` |

## Configuration

- `DISHDOWN_DATA_DIR` (default `./data`): recipes in `recipes/**/*.md`, images in
  `images/`, the database `dishdown.db`.
- `DISHDOWN_LOCALE` (default `en`): recipe parsing, grocery categories, units, meal type
  names. `DISHDOWN_LANGUAGE`: the default UI language. Both are separate settings; an
  unknown value of either stops the server.
- `DISHDOWN_AUTH` and its variables: `lib/server/auth.ts` (`parseAuthConfig`; a bad
  setting is a `ConfigError` at startup).
- "Today" is the server's time zone on the server, and the device's after mount. Set `TZ`
  in Docker.

## Server

- **SQLite** (`lib/server/db.ts`): `node:sqlite`, version in `PRAGMA user_version`. Add a
  migration to `MIGRATIONS`; never edit a shipped one. SQLite transactions do not nest:
  helpers called inside an op's transaction (`writeEntryRows`, `deleteEntryRows`,
  `pruneChecks`) open none of their own.
- **Shopping list** (`grocery-store.ts`): every change goes through
  `GroceryStore.apply(op, userId)` with a `ListOp`. `check` sets a state and never toggles,
  so a replay is harmless. `setRecipe` recomputes amounts from the index; never trust
  amounts from the client. Plan rows have `source_kind 'plan'`; recipe-page ops filter on
  `source_kind = 'recipe'`. A leftovers entry adds no rows.
  A removal (`remove`, `removeChecked`, `clear`, `removePlan`, `removeRecipe`) keeps the
  deleted rows and their checks in memory and `apply` returns an undo id (`POST /api/list`
  answers it as `undo`). The `undo` op takes the entry out of the map, so a second undo
  throws `undoExpired` (410). Entries last 30 s, at most 50, and are lost on a restart.
  Plan rows whose entry is gone are not restored, nor a line that its recipe or meal has on
  the list again (by key, #195).
  A manual `add` also counts its name (key without a unit) in `grocery_history`. The list
  page load (not `list()`) carries `frequentItems()` for the add field's suggestions.
  `list()` keeps its answer (#170) while `revision`, `index.generation`, `pantryOn()` and
  the pantry, aisle and gram-weight arrays (by identity) are the same. So every write to
  a list table must call `notifyChanged()` (a plan `moveEntry` too: the plan summary
  shows the dates), and those stores must replace their arrays, never change them. The
  answer is frozen and shared: copy it before you add fields. Inside a transaction it is
  built fresh and not kept. The recipe page uses `recipeOnList(path)`.
- **Plan** (`plan-store.ts`): applies a `PlanOp` in one transaction, then calls
  `grocery.notifyChanged()`. Meal types are seeded once (`plan.mealTypesSeeded`). Meal
  type changes need a connection; the other plan changes are queued offline (#136, see
  "Offline queue"), and so is `addToList` (#135).
- **Request ids** (`op-request.ts`, `lib/request-id.ts`): list `add`, plan `addEntry` and
  `addMealType` carry an optional `requestId`. `claimRequest` runs first in the op's
  transaction, so a refused op frees its id. A cook history `add` carries the entry `id`.
- **Note writes**: `FsRecipeStore.write` is atomic (a temp file named `.…`, which the index
  skips, then rename). `NoteLocks` (`note-locks.ts`) is one per-note queue for the editor
  and the cook history; `serialAll` locks the old and new path of a rename in sorted order.
  `checkRecipePath` guards every path from a client. A create writes a temp file and
  `link`s it, so it never overwrites. A rename and a delete use `link` + `unlink`
  (case-only rename: `rename`). After a write, the store calls `index.sync()` before it
  answers.
- **Link update on rename** (#127, `link-update.ts`): `RecipeEditStore.apply` plans with
  core `planRenameLinks` inside the rename's turn (the note's own links change there) and
  writes the other notes after it (`applyLinkUpdate`), never while holding the rename's
  locks. `EditOp.updateLinks`; the answer's `links` (`LinkUpdateSummary`). Preview:
  `GET /api/recipes/[slug]/links?to=`. `writeDataNote` puts its temp file beside the note,
  so it can write a note in a folder.
- **Data-folder notes** (`data-note.ts`): `pantry.md` and `aisles.md` (#137) write through
  `writeDataNote` (per-note queue, read in the turn, atomic rename, `link` for a create).
  `watchPantry` takes `files`; app-state reloads both stores on any event. `setAisle` is a
  file op like the pantry ops (`list-op.ts`), outside `GroceryStore.apply`, not queued;
  so is `arrangeAisles` (#145). `AisleStore.names()` is the list order the list data carries.
  Shops (#138): `list()` adds `shops`, `aisleShops` and each item's `shop` (`ListItem`);
  `setShop` (and an API `add` with `shop`) writes a `grocery_shop` row through `writeShop`,
  pruned with the check-offs. The list page's filter is `dishdown.list.shop.v1`.
  "Take from the pantry" (#132): `GET`/`POST /api/pantry/use` (`lib/server/pantry-use.ts`,
  `PantryUseOp`), needs Pantry (path gate) and Cook history (route check).
  `PantryStore.take` plans again inside the write's turn; `undoTake` keeps its own
  in-memory undos (30 s) and refuses with `pantryUndoChanged` when the file changed.
- **Trash** (`trash-store.ts`, #129): `/api/trash` lists, restores and erases notes in
  `trash/<stamp>/<path>`. An id is `<stamp>/<path>`; one that is not a Dishdown stamp and
  a valid recipe path is `trashEntryGone`. Restore goes through `RecipeStore.create`, so
  it never overwrites. Lock keys start with `:trash/` (no recipe path has a colon).
- **Tables with `recipe_path`** (`plan_entry`, `grocery_contribution`, `share_link`): a new
  one must be added to the rename in `recipe-edit-store.ts` and to `recipe-relink.ts`.
  `share_link.recipe_path` is null for a list or plan link (#140): a query of it says
  `IS NOT NULL`.
- **Share links** (`share-store.ts`, `shared-pages.ts`, #140): `link(token)` answers an
  active link of any kind; the public routes call `requireShare(app, token, kinds)`
  first (share and the kind's feature on, else 404). A plan link's recipes come from
  `weekRecipePaths` (this week by the server's date), given to `ShareStore` in app-state.
- **Relinker** (`recipe-relink.ts`): `recipe_ref` holds (path, SHA-256) for every note the
  plan, the list or a share refers to. `index.onSynced` runs it after each sync. It also
  notifies the list (and so the plan) when a sync touched a referred note (#173).
  After a sync that added or changed a note (and at start), `afterSync` in app-state
  recomputes the list rows from the notes (#187: `GroceryStore.refreshRecipeRows`,
  `PlanStore.refreshListRows`, one transaction, then `pruneChecks`) and sends one notice.
- **Cook photos**: a photo file that an edit or delete leaves without an entry is deleted,
  unless another note refers to it. Only names that match `PHOTO_PATH` are deleted.
- **Uploads**: `POST /api/photos` and `POST /api/images` take the raw body (not a form),
  sniffed by its first bytes. adapter-node's `BODY_SIZE_LIMIT` is 512K by default, so the
  page resizes images (`lib/client/photo-resize.ts`). The dev server has no body limit:
  test large uploads on the build.
- **Unused imported images** (`imported-images.ts`): at start and every 6 h, a file in
  `images/imported/` with a server-made name, older than a day, that no note in
  `recipes/` or `trash/` names (by path or by name, any case) is deleted.
- **Nutrition** (#44, `lib/server/nutrition/`): `NutritionStore` reads tables lazily
  (data folder `nutrition/<id>.json` first, then `shipped.ts`) and drops them 10 min after
  the last use; specs pass `idleMs` and `startApp({ shippedNutrition: {} })` so they never
  read the 1.7 MB table. `mapping.json` writes go through
  `NoteLocks.serial('nutrition/mapping.json')`, re-read the file, and refuse an invalid
  file (`nutritionMappingInvalid`). The gram weights are kept in memory; app-state watches
  `nutrition/` and reloads them after an outside edit (#166). A `nutrition` event in the
  data folder opens that watch again when the folder appeared or was made again (#184).
  The same event for `recipes` or `images` calls `WatchHandle.refresh()` (#213).
  `POST /api/nutrition` runs `applyNutritionOp`
  (`#lib/nutrition-types.ts`). The shipped JSON reaches the build through the
  `shippedNutrition` plugin in `vite.config.ts` (`build/server/nutrition/`); keep the
  `new URL('./data/<file>.json', import.meta.url)` form in `shipped.ts`.
- **Errors**: the server never translates. A user-visible error has a `code` and `params`
  next to its English `message` (`lib/error-codes.ts`). A new code needs a text in every
  `messages/*-errors.ts`. Only the code `conflict` means "reload"; a taken name is
  `nameTaken`.

## Auth

- **The peer address is the Node socket** (`event.platform.req.socket`). Never use
  `getClientAddress()` in production: adapter-node answers it from `ADDRESS_HEADER`. It is
  the fallback only in vite dev, which has no `platform`.
- IPv4 and IPv6 trusted-proxy rules are in separate `BlockList`s, and a peer written
  `::ffff:a.b.c.d` is read as IPv4. (`BlockList` matches plain IPv4 against an IPv6 rule
  for `::ffff:0:0/96`.)
- `basic`: a verified `Authorization` value is kept by its SHA-256 (at most 64), so scrypt
  runs once per value. `npm run hash-password` makes the same format without app imports.
  curl on Windows does not send `-u` as UTF-8: test non-ASCII passwords with a header built
  in Node.
- The 401 and 403 answers are plain text from `auth-answer.ts`, in the language of the
  pages (cookie, else `DISHDOWN_LANGUAGE`). A refusal carries a `reason`, not a text.
- Access tokens (`access-token-store.ts`, `#lib/access-token-types.ts`): `handle` checks a
  `/feed/` path itself with `tokens.verify(token, 'plan:feed')` before `auth.check`, and
  sets `locals.feedToken`; the feed route (`routes/feed/[file]`) needs it. Any failure is
  a 404. The `.ics` is built by `ical.ts` (floating local times, CRLF, folded lines).
- API (#40): `handle` checks `isApiPath` (`/api/v1/...`, `/mcp`) with
  `tokens.verify(bearerToken(...), 'api')` before `auth.check`, sets `locals.apiToken`
  and the token name as `locals.userId`; a failure is a JSON 401. The routes use
  `apiRoute` (`api-v1-http.ts`) and the shared operations in `api-v1.ts`; `mcp.ts` is the
  JSON-RPC handler. A shape change in `api-v1.ts` is a change of `docs/api.md`.
- Public paths: `isPublicPath` (`/s/...`, `/health`). Build assets and `static/` are
  served before `handle`, and in vite dev they never reach the hook.
- A change of the signed-in user clears the `dishdown-pages-*` caches and the list queue,
  every stored version (`lib/client/user-change.ts`). The layout calls `noteUser` while
  it starts, not in `$effect`, because the list page and the layout's own `$effect` send
  the queue when they mount.

## Import

- `lib/server/import/safe-fetch.ts` (`fetchPublic`) is the only way import reaches the
  network for a user-supplied address. It checks every address of a name, IP-literal hosts
  (Node skips `lookup` for them) and each redirect.
- The decided exception (#43): AI import (`ai-import.ts`) uses plain `fetch` to the
  endpoint in `DISHDOWN_AI_URL`, which is often on the local network. That URL comes only
  from the environment. The key (`DISHDOWN_AI_KEY`) goes only into the `Authorization`
  header: never to the client, a log or an error; errors name the host. Page data carries
  only `aiImport: boolean`. The answer is validated every time (`aiInvalid`), and specs
  pass `startApp({ aiFetch })`. The page waits 150 s for an AI import.
- `html-recipe.ts` reads JSON-LD, then microdata, with `cheerio/slim`. `site-rules.ts`: one
  rule per host or subdomain, never a substring. Only pescanova runs before the schema.org
  reader; all run before the text fallback.
- `import-read.ts` reads a fetched page or a pasted text. Never call it, or `cheerio`, on
  the server's main thread: `runImport` (`import-runner.ts`) runs it in a child process with a
  time and a memory limit (`importTooComplex`). It must not use the file system, the network, the
  environment or the app state.
- The program of that process is text (`virtual:dishdown-import-child`, `importChild()` in
  `vite.config.ts`), so dev, the specs and the build start it the same way.
- Specs cannot import from loopback, by design. `startApp({ fetcher })` and the `isBlocked`
  option of `fetchPublic` replace the network.
- Import and a create with an image use a 45 s client time limit: the server's fetch alone
  can take 15 s.
- File import runs in the browser (`lib/client/file-import.ts`; the unzip is `fflate`).
  `import-handoff.ts` passes one recipe to `/new` through sessionStorage.

## Client

- State from storage loads after mount (in `$effect`), never during render, or hydration
  breaks. `hydration_mismatch` is logged only in dev, so check hydration with
  `npm run dev`.
- Do not import `parseFrontmatter` (yaml) on the client.
- A recipe page is keyed by slug, because a wikilink between recipes reuses the component.
- Pages that show live data call `depends('dishdown:list' | 'dishdown:plan' |
  'dishdown:recipe' | 'dishdown:settings')`; the client calls `invalidate` with the same
  key. SSE: `/api/list/events`, `/api/plan/events` (keepalive every 25 s).
- Live pages show `newestOf(load data, last POST answer)` (`lib/client/newest.ts`): a load
  started by SSE can finish after the POST and carry an older revision.
- The client keeps one request id per action until the server answers
  (`lib/client/retry-key.ts`). Status 0 (no answer, also a timeout) keeps it for the retry.
- localStorage keys are `dishdown.<area>.v1`. Cookies: `dishdown-theme`,
  `dishdown-language`, `dishdown-units` (#130, `lib/units.ts`,
  `lib/client/units.svelte.ts`). The layout reads the language and unit cookies again
  after mount and when the back/forward cache restores a page (`pageshow`).
- Unit display (#130): densities come per request in the page data (`densities`, by
  ingredient name; the list by item key), never in the cached `RecipeView`, because the
  household's gram weights change at run time.

## Service worker

- `src/service-worker/index.ts`. SvelteKit 3 imports: `self` from `$app/service-worker`,
  `immutable`/`assets` from `$app/manifest`, `version` from `$app/env`. The layout
  registers it (`serviceWorker.register: false`) and skips it on `/s/`.
- In dev, `immutable` is empty: test the worker on the build (`node apps/web/build`).
- Caches: `dishdown-shell-<version>` (cache-first), `dishdown-pages-<version>`
  (network-first, saved copy after 4 s), `dishdown-images` (stale-while-revalidate, at
  most 300).
- Cache keys drop `x-sveltekit-invalidated`. A `__data.json` answer is saved only when its
  last digit (the page node) is `1`. A saved `/plan?week=` never answers for another week.
- After an accepted POST, the worker saves the affected pages again with their
  `__data.json` (list, plan, recipe, index), and drops a recipe's pages after a rename
  (old slug) or a delete (`slug: null`).
- The worker never saves `/new`, `/import` and `*/edit`; offline they show "You are
  offline". It never handles `/s/`.
- Updates (#98): no `skipWaiting()` in `install`; the worker skips the wait only on the
  message `{ type: 'skip-waiting' }` (`lib/client/sw-update.ts`). Trap: `activate` calls
  `clients.claim()`, so a first install fires `controllerchange` too; reload only after
  `applyUpdate()`, once.
- Offline queue: `lib/client/list-queue.ts` (`dishdown.list.queue.v4`). It holds check-offs,
  typed items (with their request id), recipe adds (`setRecipe`), planned ranges (plan
  `addToList`), plan changes (`plan-queue.ts`: `addEntry`, `moveEntry`, `setScale`,
  `removeEntry`, `setRedom`, `setWindow`, `setWindows`, `copyWeek`), pantry page lines
  (`pantry-queue.ts`: `add` with its request id, `remove` by line text) and the list's
  "Add to pantry"; `sendPendingOp` routes each one. List removals are not queued. The
  coalescing and the overlays (`applyPlanQueue`, `applyPantryQueue`) are pure functions
  with specs. A meal added offline has no server id: the page numbers it from its request
  id (negative) and a change of it edits the queued `addEntry`. The list, plan and pantry
  pages send the queue and report what the server refused; the layout sends it on other
  pages (not `/s/`) on mount, on `online` and after each navigation. Every send runs in
  `exclusive()` (module chain plus Web Locks) and reads the queue from storage first, so
  two senders never send one op twice (a resent removal would be refused as gone).
  A page changes the queue from `currentQueue(storage, pending)`, never from its own copy:
  a write from an old copy dropped a queued range (#186). While
  the shopping list is off, its ops stay stored (`sendableOps`); plan and pantry ops are
  always sent and a `featureOff` 404 refuses them. Trap: `isCheck` and `isAdd` look at
  `kind` first, because new kinds also have `key` or `requestId` fields.
- To go offline in a test, stop the server. CDP offline emulation does not cover the
  worker's own requests.

## UI text, themes and layout

- `lib/i18n/messages/en.ts` is the source of truth; its header has the rules. Per-area
  files `en-<area>.ts` and `pt-PT-<area>.ts` spread into it. `t()` and `currentLanguage()`
  come from `use.svelte.ts`.
- On the server, `t()` reads only `page.data.language`: module state is shared by every
  request. Never cache `t()` at the top of a script. A loop variable named `t` shadows it.
- Themes: `lib/theme.ts` and `lib/client/theme.svelte.ts`. `handle` writes the theme into
  `app.html`; an inline script reads the cookie again before paint for cached pages.
- Colour tokens are `light-dark()` values. Do not add a `prefers-color-scheme` media query:
  it ignores a forced theme. In eInk `--accent-soft` is white, so a selected state needs
  another mark.
- Controls use `--control-radius` and `--control-h-*`. Pills (999px) are only for chips,
  tags and badges.
- Below 34rem the menu is a bottom bar, and `--nav-space` lifts fixed bottom elements. A
  new fixed or sticky bottom element must add `--nav-space` too.
- `FilePicker.svelte` replaces the browser's file input, whose text is in the browser's
  language.

## Svelte traps

- A writable `$derived` holds a plain object. `bind:value={form.x}` on it changes nothing
  reactive. Use `$state` for a form that inputs bind into, and reset it by hand.
- `bind:value` on `<input type="number">` stores a number (null when empty), whatever the
  type says. Read such values through a `text()` helper.
- `x ??= (async () => { …; finally { x = null } })()` breaks when the task ends without an
  `await`. Use `singleFlight`.
- `res.pipe(gunzip)` does not pass an abort on: use `stream.pipeline`.

## Testing

- Specs live in `src/**/*.spec.ts` and are typechecked by `svelte-check`.
- Server specs pass `database: ':memory:'` to `startApp` and copy `examples/pt-PT` to a
  temp folder. Call `AppState.close()` before a temp folder is removed: Windows keeps the
  file locked.
- A spec that needs a missing note must move it out of `recipes/` or change it: a plain
  rename inside the folder is followed by the relinker.
- After a server module reloads in dev, `instanceof SuggestError` (and other error
  classes) can fail and answer 500. Restart the dev server before you trust an error
  status.
- Viewport checks: inject same-origin iframes of a given size into one tab, then take a
  screenshot or measure `scrollWidth - clientWidth`. The dev server reloads open tabs while
  the gate runs `svelte-kit sync`: measure after the gate.
