# Dishdown: Redom Kitchen — design

Status: **nothing built yet.** Written 2026-11-08 at the end of a brainstorm in the
`obsidian-recipebox` repository. §4, §7 and the licence confirmed by the user 2026-11-09. Sections marked **Open** are not decided. Do not treat a
proposal in this file as a decision unless it says **Decided**.

## 1. What this is

Dishdown is a self-hosted web app for recipes, weekly meal plans and shopping lists. The
recipes are plain Markdown files on disk. It is a standalone clone of the feature set of a
personal fork of the Obsidian plugin Recipe Box (`<plugin-repo>`),
without Obsidian.

The name: **Dishdown** is dish + Markdown. **Redom Kitchen** is a play on words: *(Re)stos
de (On)tem*, "yesterday's leftovers", said quickly, sounds like "Redom". Use `dishdown` for
everything functional (repository, package, image, container, URL, PWA label). Use the full
"Dishdown: Redom Kitchen" only for display: README title, home page title, about screen.

Name checks, 2026-11-08: GitHub repositories, npm, Docker Hub user and organization, and the
GitHub account `dishdown` were all free. Domains were not checked.

## 2. Why it exists

Two requirements drove the plugin fork. They carry over unchanged:

1. **A condensed shopping list in Portuguese (pt-PT).** The fork solved this with a
   rule-based parser and a pt-PT vocabulary. Mealie's parser is an English-only CRF model,
   and its upstream library has no plans for other languages. Tandoor needs every food and
   unit alias entered by hand. That parser and vocabulary are the main asset to port.
2. **Weekly menus that adapt to a per-day lunch schedule.** Each day has a lunch window for
   a household member, for example `13h30~15h`, or `N/A`. The window decides if lunch happens
   at home and how much cooking fits. No product models this. The plugin could not either,
   because its meal plan is weekday-based and not dated. **Dishdown removes that
   limit**: the meal plan is dated, so a per-day attribute is a normal column.

Do not let parser polishing replace work on requirement 2. Requirement 1 was a
prerequisite. Requirement 2 is the goal.

No existing self-hosted app has parity (surveyed 2026-11-08): Mealie, Tandoor, KitchenOwl,
Cooklang + CookCLI, Recipe Machine. Each fails on at least one of these: Markdown as the
source of truth, pt-PT parsing, or an integrated plan + list + suggestions + history.

## 3. Constraints

- **Decided:** new repository, built from scratch in `<dishdown-repo>`. It is not a
  fork of the plugin. Code is copied from the plugin and adapted.
- **Decided:** self-hosted on a Raspberry Pi, in Docker, reached over a Tailscale network.
- **Decided:** authentication is optional and configurable. No auth is necessary at first.
  See §7.
- **Decided:** intended to become a public open-source project. Defaults and docs must work
  for strangers, not only for this household.
- **Out of scope for now:** any synchronization with an Obsidian vault.
- **Goal:** light on server resources, but a modern UI.

## 4. Stack

**Decided** (confirmed by the user 2026-11-09):

- **SvelteKit (latest major, 3.x at 2026-11-09) + Svelte 5 with `adapter-node`.** One Node
  process serves the UI and the API (`+server.ts` routes and form actions). The user chose
  the latest major over SvelteKit 2 on 2026-11-09; use the latest TypeScript the toolchain
  accepts. The user's blog (`<reference-blog>`) still uses SvelteKit 2, so it is a
  reference for conventions, not for APIs.
- **Compiler strictness in `packages/core`: Decided.** Keep the strict flags
  (`noUncheckedIndexedAccess`, `verbatimModuleSyntax`). Fix the errors in ported plugin code
  as they show up, with the smallest change that keeps behaviour, and confirm it with the
  ported tests and the §12 baselines.
- **Why not htmx:** the domain code is TypeScript and must be reused (§5). The UI has a lot
  of client-side state: a drag-and-drop planner, recipe scaling, several timers, and a
  shopping list that must work offline. htmx is a poor fit for these.
- **Workspace:** `packages/core` (pure TypeScript, no framework) and `apps/web` (SvelteKit).
  **Decided: npm workspaces.** The user accepted npm, Bun or pnpm, whichever the tooling
  makes easiest. npm wins because Node is the runtime everywhere (`adapter-node`,
  `node:sqlite`, the `node:26-slim` image): npm ships with that image and with
  `actions/setup-node`, so the Dockerfile and CI need no second tool. Bun as the runtime is
  ruled out because the storage layer depends on `node:sqlite`. The blog also uses npm.
- **Node version: Decided, Node 26.** Pin it the same way as the blog: `.nvmrc`,
  `package.json` `engines`, the build image, and `engine-strict=true` in `.npmrc`.
- **Storage:** see §6. SQLite through the built-in `node:sqlite` module, so the image has no
  native build. Checked 2026-11-09 on Node v26.8.2 (Windows): it loads without an
  `ExperimentalWarning` and bundles SQLite 3.53.4. Recheck on the arm64 image in §11 step 8.
- **Avoid native dependencies.** Native modules are the most common cause of failed arm64
  builds. Specifically, do not use `sharp` or `better-sqlite3`.

## 5. Porting the domain logic from the plugin

Source: `<plugin-repo>`, branch `merge/upstream-0.3.0`
(`d5c46b3`, plugin version `0.3.0-develop.1`). 880 tests in 107 files pass there.

Outside `src/ui/`, the coupling to Obsidian is narrow. Count of files that import
`obsidian`: `src/parser/` 4 of 35, `src/grocery/` 5 of 15, `src/importer/` 4 of 27,
`src/ui/` 112 of 148. The non-UI code uses these Obsidian APIs:

| Obsidian API | Used for | Replacement |
| --- | --- | --- |
| `App`, `TFile`, `TFolder` | File reads and writes | A `RecipeStore` interface, implemented with `node:fs` |
| `CachedMetadata`, `getAllTags` | Frontmatter and tags | The `yaml` package, results held in the index |
| `requestUrl` | URL import, image download | Server-side `fetch` (no CORS limits) |
| `moment` | Dates | `date-fns` or `Temporal` |
| `stringifyYaml` | Frontmatter writes | The `yaml` package |
| `MarkdownRenderer` | Rendering body text | `micromark` or `markdown-it`, on the server |

Modules to move into `packages/core`, roughly in this order:

1. `src/parser/` — ingredient parsing, quantities, the vocabulary, the RecipeMD and heading
   readers. Bring its tests and make them pass before anything else.
2. `src/grocery/` — consolidation and merge keys. Drop the code that writes the grocery note.
3. `src/suggester/` — scoring and filter modes.
4. `src/importer/` — URL and text import, the schema.org JSON and Mealie importers.
5. `src/recipemd/`, `src/recipe-edit/` (the line-level write logic, not the modal),
   `src/recipe-history/`.

`src/sharing/` does not need porting. In Dishdown a share is a public read-only route (§8).

The plugin is licensed **GPL-3.0-or-later** upstream (`AdamArcane/obsidian-recipebox`; its
`LICENSE` and `package.json` agree — an earlier draft of this file wrongly said MIT,
corrected 2026-11-09). Keep the copyright notice for the copied code. **Decided:** Dishdown
is licensed under AGPL-3.0 (SPDX `AGPL-3.0-only` unless the user asks for `-or-later`). GPL
v3 §13 allows GPL-3.0 code to be combined with AGPL-3.0 code in one work. The upstream GPL
notice is kept in `THIRD_PARTY_NOTICES` and in the headers of the copied files.

### Parser rules that must survive the port

These were each found through a wrong-amount bug. Carry them, and their tests, over:

- **Vocabulary layers, highest precedence first:** user aliases, then the selected locale,
  then the built-in English table. A locale can suppress a base form. pt-PT suppresses `c`,
  because a lone `c.` is a *colher*, not a cup.
- **Size and preparation words are droppable qualifiers** (`média`, `grande`, `picada`,
  `em cubos`). They move into the note, so `cebola (picada)` and `cebola` merge on the list.
- **Variety words are identity and never merge** (`roxa`, `preta`, `branco`, `integral`,
  `doce`). The qualifier list is explicit, never derived from morphology.
- **Ambiguous words stay out entirely:** `molho` (a bunch or a sauce), `grosso`/`fino`
  (`sal grosso` and `sal fino` are two products).
- **English qualifiers (Decided, 2026-11-27):** `to taste`, `to serve`, `for serving`,
  `as needed`, `small`, `medium`, `large`, `minced`, `grated`, `sliced`, `diced`, `finely`.
  They apply to the English locale only; other locales do not inherit them, so the pt-PT
  §12 numbers do not move. `chopped` stays out: "chopped tomatoes" is a canned product.
- **Plain water is not shopping (Decided, 2026-11-27):** `water` and `água` go to the
  "other" category in both locales. Bottled water keeps its phrase (`sparkling water`,
  `água com gás`, `água mineral`) in the drinks category.
- **Units, qualifiers and numerals are disjoint sets.** `q.b.` in two sets once put salt on
  the list twice.
- **A multiplier noun is a unit, never a numeral** (`dúzia`). A plural unit form never
  multiplies the amount (`2 dúzias` is a quantity of two).
- **Parse entry points must not silently default to English.** In the plugin they default to
  `{}`, so a call site that forgets the options parses English with no type error. Make the
  locale a required argument in `core`.
- **CRLF.** 26 of the 71 real recipes are CRLF (67 when this file was first written). Every fixture set needs a CRLF case.

## 6. Data model

```
/data
  recipes/*.md     source of truth, one recipe per file
  images/          thumbnails made at import time
  dishdown.db      SQLite: meal plan, shopping list, settings, shares
```

One volume (`/data`) is the full backup.

- **Recipes are Markdown files.** Read both formats the plugin reads: RecipeMD (`---`
  dividers) and heading-based (`## Ingredients` / `## Instructions`). Write RecipeMD.
- **Cook history stays in the recipe frontmatter**, as a structured array. It belongs to the
  recipe and stays portable.
- **Meal plan, shopping list, settings and shares are in SQLite.** One check-off is one small
  write. Two phones can check off items at the same time without a conflict.
- **The meal plan is dated.** Each day can carry attributes such as the lunch window and
  "lunch at home". This is what makes requirement 2 possible.
- **Optional:** auto-commit `recipes/` to a local git repository after each write, as a free
  edit history.

### Recipe note shape

The real corpus uses this shape. New notes and imports must produce it:

```
---
tags:
  - Food
  - Meat          # exactly one of Meat / Fish / Vegan / Pasta / Sides / Dessert
source: <url>
image: <url>
servings: "4"     # quoted string, bare integer
created: 2026-08-09 23:30
carbs: / fat: / protein: / calories:   # in this order, omitted when unknown
---
# Title

optional description

---

- *200 g* fiambre     # RecipeMD amount emphasis
- Sal q.b.            # no amount, no emphasis

---

1. Step

## Notas
```

- `*amount*` emphasis is part of RecipeMD. When writing it, split the leading amount span and
  keep both halves byte-identical. Do not rebuild the line from the parser output, because
  the parser canonicalises units.
- Sub-group headings inside a RecipeMD body are `###`. A level-2 heading ends the method.
  This is a deliberate divergence from the RecipeMD spec, which has no notes section and
  treats everything after the second divider as instructions.
- `\b` after an accented unit fails under the `u` regex flag. Use a lookahead.

## 7. Authentication

**Decided:** optional and configurable, with these modes (confirmed by the user 2026-11-09),
selected with one environment variable, `DISHDOWN_AUTH`:

| Mode | Behaviour | Typical setup |
| --- | --- | --- |
| `none` (default) | No login | Behind Tailscale |
| `basic` | HTTP basic auth, hashed password from an env var or a secret file | Small public setups |
| `header` | Trust a user header from a reverse proxy | `tailscale serve` (`Tailscale-User-Login`), Authelia, Authentik |
| `oidc` | OpenID Connect login | Later, for public users |

How the comparable apps do it (checked 2026-11-08):

- **Mealie:** built-in accounts, plus LDAP (`LDAP_AUTH_ENABLED`) and OIDC
  (`OIDC_AUTH_ENABLED`, `OIDC_SIGNUP_ENABLED`, groups from `OIDC_GROUPS_CLAIM`).
- **Tandoor:** built-in accounts, LDAP (`LDAP_AUTH=1`), social and OIDC login through Django
  Allauth (`SOCIAL_PROVIDERS`, `SOCIALACCOUNT_ONLY` with a fallback local login form), and
  proxy header auth (`REMOTE_USER_AUTH=1`). Tandoor's docs warn that without correct proxy
  configuration, anyone can sign in as any user.

Rules for Dishdown:

- **Header mode must not trust a header from any client.** Accept it only when the request
  comes from a configured trusted proxy address. Otherwise a client can send the header
  itself. Document this in the README with the same strength as Tandoor's warning.
- **Basic auth needs HTTPS.** Over Tailscale, `tailscale serve` provides it.
- **Put all auth in one SvelteKit `hooks.server.ts` handler**, so a new mode is one branch.
- **Share links (§8) bypass auth by design** and expose only the shared recipe.
- **Decided:** households. Mealie and Tandoor both have multi-user households. Dishdown
  starts as one household; multi-household support is deferred. Keep a user id on cook history and check-offs from the
  start, so the "who checked this" display works in `header` mode.

## 8. Feature set

The plugin's features, and how each one maps to Dishdown:

| Plugin feature | Dishdown |
| --- | --- |
| Recipe card: scalable ingredients, steps, nutrition, configurable header badges | Server-rendered recipe page; scaling on the client |
| Layouts for desktop and mobile, cook mode that keeps the screen awake | Responsive layout; Wake Lock API |
| Inline timers from duration phrases, several at once, audio alert | Client-side timers, kept across pages |
| Weekly meal plan with drag and drop, unscheduled queue, custom meals | **Dated** meal plan, per-day attributes, queue |
| Suggester: named modes, filters, scoring (rating, least recent, never made) | Same, from `core`, against the in-memory index |
| Grocery list: consolidated, grouped by category, recipe or source; ad-hoc items; export | Same; check-offs synced live to other devices |
| Structured recipe editor; "Open as Markdown" fallback | Same; CodeMirror 6 for the Markdown fallback |
| Cook history with date, notes and photo | Same, in frontmatter |
| Import from URL, pasted text, Mealie, schema.org JSON | Same; server-side fetch |
| Share link with expiry and revoke | Public read-only route with a random token |

New in Dishdown:

- **Lunch-schedule-aware planning (requirement 2).** Each day carries a lunch window. The
  planner and the suggester use it, for example short recipes on short-window days and no
  lunch on `N/A` days.
- **"Redom" (leftovers).** Mark a planned dinner to make extra, and the next day's lunch is
  planned as leftovers of it. The grocery list scales that recipe up. This connects the joke
  in the name to requirement 2.
- **Per-site import selectors for Portuguese sites.** In the plugin, `recipe-scrapers`
  resolved 1 of 6 Portuguese domains in the corpus (only `pingodoce.pt` has real Recipe
  JSON-LD). The others need site selectors: `pescanova.pt` (microdata),
  `dietaeasyslim.com` (now `nutricaoeasyslim.com`; the old host redirects), `alimentacaosaudavel.dgs.pt`, `dieta3passos.pt` (Yoast only) and
  `milaneza.pt` (no structured data). DGS never closes its `<li>` tags, so take only the
  direct text nodes. Pingo Doce's `HowToStep` has both `name` ("Passo 1") and `text`; use
  only `text`.

## 9. Efficiency

- **Parse once.** At startup, parse every recipe into an in-memory index. A file watcher
  reparses only the changed file. 68 recipes take milliseconds.
- **Render on the server; run only the interactive parts on the client.** The recipe page is
  mostly static HTML.
- **Thumbnails are made once, at import.** Resize on the client before upload, or with a
  pure-WASM resizer on the server. No `sharp`.
- **PWA with a service worker.** It caches recipes and the current shopping list. Offline
  check-offs are queued and sent later. A service worker needs HTTPS (`tailscale serve`).
- **Live updates with Server-Sent Events**, not WebSockets.
- **Measure early.** Before adding a dependency of real size, measure the container's memory
  on the Pi. A target to verify: under 100 MiB resident at idle.

## 10. Deployment

- **Image:** built in GitHub Actions with `docker buildx` for `linux/arm64` and
  `linux/amd64`, pushed to `ghcr.io/ophionos/dishdown`. The Pi only pulls.
- **Base:** `node:<version>-slim` (Debian, glibc). Not Alpine.
- **`compose.yaml`:** one service, one `/data` volume, `mem_limit: 256m`,
  `--max-old-space-size=160`, and the image's `HEALTHCHECK` on `/health`.
- **Network:** bind to localhost or a private Docker network, and publish with
  `tailscale serve`. This is also what makes `header` auth safe.

## 11. Order of work

1. Repository scaffold: workspace, `packages/core`, `apps/web`, CI that runs typecheck,
   tests and the build. (**Decided** 2026-11-09: Docker moves to the last step.)
2. Port `src/parser/` and its tests into `core`. Make them pass. Make the locale a required
   argument.
3. Read-only app: recipe index, gallery, recipe page, scaling, timers.
4. Shopping list: SQLite, consolidation from `core`, offline, SSE.
   **Decided** (user, 2026-11-09): split in two commits. **4a:** the list in SQLite, add
   from the recipe page, manual items, idempotent check-offs, live sync with SSE. **4b:** the
   service worker, the offline cache and the queue of offline check-offs.
   **Decided** (user, 2026-11-09): grocery categories get a pt-PT layer, with pt-PT category
   names and keywords. `categorize` takes a required locale and matches whole words, not
   substrings. Measured before the change on the §12 corpus: 326 of 364 keys in "Other", and
   most of the other 38 wrong (`alecrim` in Alcohol through "ale", `pescada` in Nuts & Seeds
   through "pecan").
5. Dated meal plan with the per-day lunch window, and "Redom" leftovers.
   **Decided** (user, 2026-11-09):
   - **Meal types are configurable**, like the plugin: an ordered list in settings
     (SQLite), not two fixed slots.
   - **A time window per meal type and day.** Any meal type can carry a window on a given
     day: a start time and an end time, or "not at home". It is shown as `13h30~15h`. The
     app computes its length and compares it with a recipe's total time. The lunch window
     of requirement 2 is the window of the lunch type.
   - **A Redom has a number of extra portions**, by default the recipe's servings (×2). The
     grocery list scales that meal by (servings + extra) / servings. The next day gets a
     leftovers entry linked to the dinner. **When that slot is "not at home", the
     leftovers go to the unscheduled queue.**
   - **Decided** (user, 2026-11-09, after step 5 was built): one setting names the meal type that
     receives Redom leftovers. It defaults to the type named "Lunch" or "Almoço", else the
     first type. Without a servings value, a Redom doubles the meal.
   - **The plan reaches the list through a button per date range** ("Add days to list").
     Each planned meal is its own source on the list, so removing it from the plan removes
     its lines.
6. Suggester, import, editing, cook history, sharing.
   **Decided** (user, 2026-11-09):
   - **Five commits**, each verified before the next: **6a** cook history and the
     frontmatter writer, **6b** suggester, **6c** structured editor, **6d** import,
     **6e** share links. The suggester needs the history ("least recent", "never made").
   - **A cook history photo is a frontmatter field** of its entry (`photo:
     images/<file>`, beside `id`, `date` and `note`). The file is in `/data/images`.
     Dishdown does not write the plugin's generated `## Cook History` body section.
   - **The suggester works per meal slot.** "Suggest" on a slot of `/plan` ranks recipes
     with the plugin's modes (stored in SQLite) and hides recipes longer than that
     slot's window.
   - **No git auto-commit of `recipes/` for now.** Writes are atomic (temp file, then
     rename). The `/data` backup is the safety net.
   - **Decided** (built in 6b, 2026-11-09; confirmed by the user 2026-11-16): the three built-in modes are seeded once into SQLite
     (`suggester_mode`, migration 3). The panel opens from a slot's add form, and the
     mode choice is remembered per device. A recipe without a total time is not hidden
     by a window. An "away" slot gets no suggestions.
   - **Decided** (user, 2026-11-09; built in 6b, against the plugin): a date field scores as its day number, so a
     later date is a higher value. The plugin scored "days since today", which turned
     the date rules round: "Rediscover" (`lastMade` favor-low, meant to favor neglected
     recipes) put the recipe made yesterday first.
   - **Decided** (user, 2026-11-09): a mode editor (add, edit filters and rules,
     reorder, delete and pick the default) on a `/settings` page, as a 6b follow-up
     commit before 6c. Built 2026-11-09. A built-in mode can be edited and reset, not
     deleted.
   - **Decided** (user, 2026-11-09): 6c has both an editor for an existing recipe and a
     "New recipe" form (title, folder). 6d import prefills the same form, as in the
     plugin.
   - **Decided** (user, 2026-11-09): the "Open as Markdown" fallback uses CodeMirror 6,
     loaded only on the edit page.
   - **Decided** (user, 2026-11-09): an opt-in rename, as in the plugin. A checkbox
     renames the file, and Dishdown rewrites `recipe_path` in `plan_entry` and
     `grocery_contribution`. Wikilinks in other notes are not changed.
   - **Decided** (user, 2026-11-09; against the plugin): the structured editor also
     edits RecipeMD notes. 69 of the 71 corpus recipes are RecipeMD, and the plugin
     refused their ingredients and steps. The ingredient block between the breaks and
     the method after the closing break are sections, with the plugin's eligibility
     rule (only list items and sub-headings) and its per-section conflict check.
   - **Decided** (user, 2026-11-09): the "New recipe" form has a "RecipeMD format"
     checkbox, checked by default, so new notes match the household's notes.
   - **Decided** (built in 6c, 2026-11-09; confirmed by the user 2026-11-16): the edit page is `/recipes/<slug>/edit` and
     the New recipe form is `/new`, not `/recipes/new`, which would hide a recipe whose
     slug is `new`. A section is one textarea (one item per line, `## Name` for a
     group); a section that is not a simple list is read-only there, with a pointer to
     the Markdown tab. The save sends only the changed sections and fields. The Markdown
     tab saves the whole file and is refused when the file's hash changed; the two tabs
     do not share unsaved changes. A rename to a name that is taken refuses the whole
     save, so nothing is written. Every recipe write (editor and cook history) runs in
     one per-note queue. The editor pages need a connection: the service worker never
     saves them.
   - **Decided** (user, 2026-11-09): 6d imports from a URL and from pasted text, into
     the New recipe form. schema.org JSON files and Mealie exports come in a later
     commit.
   - **Decided** (user, 2026-11-09; against the plugin): Dishdown reads recipe pages with
     its own schema.org Recipe reader (JSON-LD and microdata) on cheerio, not with
     `recipe-scrapers`, which resolved 1 of 6 Portuguese domains in the corpus.
   - **Decided** (user, 2026-11-09): the per-site selectors for Portuguese sites are a
     separate commit after 6d, tested against saved pages of each site.
   - **Decided** (user, 2026-11-09): the import fetch takes only `http` and `https`, and
     refuses loopback, private and link-local addresses, also after a redirect. Limits:
     5 MB and 15 s. The recipe image is saved into `images/` as it is, without resizing.
   - **Decided** (built in 6d, 2026-11-09; confirmed by the user 2026-11-16): the import section is at the top of `/new`.
     An import fills the form and writes nothing; when the form already has text, it
     asks before it replaces it. The folder and the format stay as chosen. Instagram is
     refused; a YouTube or TikTok page is read from its meta description with the
     pasted-text parser (the locale's section words), as in the plugin. Any other page
     needs schema.org Recipe data (JSON-LD first, then microdata); without it, the page
     points to "Read text". The image is downloaded when the recipe is created, to
     `images/<title>.<ext>` (a number is added when the name is taken; the type comes
     from the file's first bytes; SVG is refused). When the download fails, the note
     keeps the URL. A name that is taken is checked before the download. The form
     also has Image, Source and Nutrition fields. Import needs a connection.
   - **Decided** (the user left these three to Claude, 2026-11-09, after the bug bash):
     - A note renamed or moved outside Dishdown (Obsidian, a sync tool) keeps its plan
       entries and list items: after each index sync, a note that the plan or the list
       refers to and that is gone is linked to the new path when exactly one note that
       nothing refers to has the same bytes (SHA-256). A rename does not change the
       bytes, so the match never guesses. A note that is renamed and edited in the same
       moment stays "no longer in the recipes folder"; nothing is matched by title.
     - Saved pages of recipe sites are other people's content: they are not committed.
       They go in `fixtures/pages/` (gitignored, like `fixtures/corpus/`), and their
       tests skip with a warning without them. Each per-site rule also has a small
       hand-made page in the repository that copies only the page structure, so the
       rule is tested in every run.
     - A page without schema.org Recipe data is read as text: the main text of the
       page (`main`, `article` or the body, without scripts, navigation, header and
       footer) goes through the pasted-text parser. The result is used only when it
       has ingredients or steps, always with a warning to check every field. Per-site
       rules, when they come, run before this fallback.
   - **Decided** (user, 2026-11-09): when a note has frontmatter cook history, the
     recipe page hides the plugin's generated `## Cook History` body section. The file
     is not changed.
   - **Decided** (user, 2026-11-09): a cook photo file in `images/cooked/` is deleted
     when its entry is deleted, or an edit replaces or removes it, and no other
     entry refers to it. A file left by an upload whose history save then failed is
     not cleaned up.
   - **Decided** (user, 2026-11-16): 6e share links.
     - The public address is `/s/<token>`. The token is 128 random bits.
     - A link expires after 1 day, 7 days or 30 days, or never. The default is 7 days.
     - A link is created and revoked on the recipe page. `/settings` lists the active
       links, each with a revoke button.
     - The shared page shows only that recipe, with scaling and timers, and serves only
       that recipe's images. It has no navigation into the app, no editing, no cook
       history and no list or plan actions.
   - **Decided** (user, 2026-11-19; built in 6e):
     - The token is stored as it is in `share_link`, so `/settings` can show the address
       again. Revoke deletes the row. An expired row is deleted at the next listing.
     - An unknown, revoked or expired token and a note that is gone give the same 404.
     - The shared page data leaves out the cook history, the cooked count, the last-made
       date, the favourite mark, the rating, the note's path and every frontmatter key
       but the source and the four nutrition numbers. A wikilink is plain text.
     - Images are served at `/s/<token>/images/...`, and only the paths that the shared
       page refers to. Cook photos are not among them.
     - A share link follows a rename of its note, in Dishdown and outside it.
     - A recipe has at most 20 active links.
     - The shared page sends `Referrer-Policy: no-referrer` and `X-Robots-Tag: noindex`,
       is not cached, and does not install the service worker. The layout registers the
       worker on every other page.
   - **Decided** (user, 2026-11-19): file import (schema.org JSON and Mealie exports).
     - The browser reads the files: `.json` files and `.zip` files (a Mealie recipe
       export with its image). It converts them with core code and creates each recipe
       through the normal create. Bundled images are resized in the browser.
     - A batch page `/import`, linked from `/new`: pick files, see "N recipes found, M
       not recognized", choose the options, import, then see one result per recipe. One
       recipe from the files can open in the `/new` form for review instead.
     - A taken name: the user chooses "Skip" (the default) or "Keep both" (`Name (2)`).
       An existing note is never overwritten.
     - The folder is chosen on the page, with the existing folders as suggestions. The
       default is the root of `recipes/`.
   - **Decided** (user, 2026-11-20; built with the file import):
     - Core ports the plugin's `file-import/` without Obsidian: unit grouping (arrays,
       `@graph`, one bundled image per zip folder), format detection (Mealie first), and
       the Mealie adapter. A schema.org file goes through `schemaRecipeToExtracted`. The
       zip reader (`fflate`, bundled) is client code. A Mealie full backup
       (`database.json`) is refused with the plugin's message.
     - A bundled image is uploaded first (`POST /api/images`, the raw body, checked by its
       first bytes) into `images/imported/` with a server-made name. The create takes
       that path in `image`. When the create fails, the server deletes the upload.
     - "Keep both" is a create option (`ifTaken: 'number'`): the server picks the first
       free `Name (n)` under the note lock, so two tabs cannot take the same name.
     - Recipes are created one at a time, in file order. One failure does not stop the
       batch. The page has a Stop button.
     - `/import` is not saved by the service worker, like `/new`.
   - **Decided** (user, 2026-11-16): the order of the remaining work is the per-site
     import rules and 6e, then step 7, then step 8. The import of schema.org JSON files
     and Mealie exports fits between them.
7. Auth modes beyond `none`.
   **Decided** (user, 2026-11-16): step 7 builds `basic` and `header`. `oidc` stays for a
   later step.
   - **Decided** (user, 2026-11-20):
     - `basic` has one shared password. Any user name is accepted, and actions carry no
       user id (as in `none`).
     - The password hash is scrypt from `node:crypto`. A script prints a hash, so no
       runtime dependency is added.
     - When the signed-in user on a device changes, the page clears the
       `dishdown-pages-*` caches and the check-off queue before it does anything else.
       There is no Sign out button.
     - `header` mode needs `DISHDOWN_TRUSTED_PROXIES` (addresses or CIDRs). Without it
       the server does not start. The check uses the socket address, never
       `X-Forwarded-For` or adapter-node's `ADDRESS_HEADER`.
   - **Decided** (user, 2026-11-20; built in step 7):
     - Variables: `DISHDOWN_AUTH` (`none`, `basic`, `header`; another value stops the
       server). `basic`: `DISHDOWN_BASIC_PASSWORD_HASH` or
       `DISHDOWN_BASIC_PASSWORD_HASH_FILE` (Docker secrets), exactly one.
       `header`: `DISHDOWN_TRUSTED_PROXIES` and `DISHDOWN_AUTH_HEADER` (default
       `Tailscale-User-Login`).
     - Hash format `scrypt$<log2 N>$<r>$<p>$<salt>$<hash>` (base64url). The check uses
       `timingSafeEqual`. A verified `Authorization` value is kept in memory (by its
       SHA-256), so scrypt does not run on every request.
     - A wrong password answers 401 after a 1 s delay. There is no lockout: behind a
       proxy every client has the proxy's address, so a lockout would lock out the
       household.
     - `header`: a request from an address that is not trusted gets 403, with or
       without the header. A trusted request without the header, or with a value that
       is empty or longer than 200 characters, gets 403. The user id is the trimmed
       header value.
     - Without auth: `/s/...` (share links) and `/health`. Build assets and the files
       in `static/` are served by adapter-node before the hook and hold no household
       data.
     - The layout data carries the user id. The device keeps the last one in
       localStorage `dishdown.user.v1`.
7b. Interface work from the user's first walkthrough (2026-11-27). **Decided** (user,
   2026-11-27): this comes before step 8, so the first image has it.
   - The top bar menu items have the shape of every other control: `--control-radius`
     and `--control-h-s`, with the label centered (they were pills, 2 px off center).
   - Recipes view: a Grid/List toggle next to the filters. List mode is compact rows:
     title, folder, total time, last made. The choice is per device (localStorage).
   - Themes: System (the default), Light, Dark, AMOLED and eInk, chosen on
     `/settings`, per device. The choice is a cookie, so the server renders the theme
     and the page does not flash. AMOLED: a pure black background and no grey panels.
     eInk: black on white, high contrast, no transitions, no shadows, grayscale images.
   - UI language, separate from the locale. `DISHDOWN_LOCALE` stays the parsing and
     grocery locale. A new `DISHDOWN_LANGUAGE` sets the default UI language (default
     `en`; an unknown value stops the server). `/settings` lets a device pick another,
     kept in a cookie. The first languages are `en` and `pt-PT`.
7c. Decisions from the UX passes (2026-11-28). **Decided** (user, 2026-11-28):
   - Pantry staples start not selected in the "Add to list" dialog: lines named salt,
     pepper or water (per locale, with their usual variants), and lines whose note has
     the locale's "to taste" qualifier (`q.b.`, `a gosto`; `to taste`, `as needed`).
     Core: `grocery/pantry.ts`. The reader can still select them; they carry a
     "Pantry" badge. A planned meal's list rows are not changed: they still take
     every line.
   - A recipe can be deleted, from the bottom of its edit page, after a confirm
     dialog. The note moves to `trash/<time>/<path>` next to `recipes/` in the data
     folder; nothing is erased, and there is no restore button (move the file back).
     The delete checks the SHA-256 of the file the page loaded, like the Markdown
     save. Plan entries, list rows, share links, images and cook photos stay; the
     plan and the list show the recipe as missing, and the relinker follows the note
     if it comes back.
   - On a phone (below 34rem) the main menu is a bar at the bottom of the screen,
     with an icon over each label. `--nav-space` lifts the timer tray and the editor's
     save bar above it.
8. Docker (§10): `Dockerfile`, `compose.yaml`, the multi-arch image build in CI, and the
   `node:sqlite` recheck on arm64.
   - **Decided** (user, 2026-11-27):
     - The repository `ophionos/dishdown` is public, so the ghcr package is public and
       the Pi pulls without a login.
     - `image.yml` runs after CI passes on `main` and pushes `:main` and
       `:sha-<short>`. A manual run with a version pushes `:<version>` and `:latest`.
       There is no tag trigger.
     - The Pi runs with `DISHDOWN_AUTH=none`, behind `tailscale serve` on the host.
     - The recipes reach the Pi's `/data/recipes` once, by a copy over SSH.
     - The deploy to the Pi is a later session, from `docs/deploy-pi.md`.
   - Built: the runtime stage has only `apps/web/build` (no `node_modules`) and no `RUN`
     step, and the build stage runs on `$BUILDPLATFORM`, so the arm64 image needs QEMU
     only for its smoke test. The image runs as `node` (uid 1000) with
     `SHUTDOWN_TIMEOUT=5`; `sveltekit:shutdown` closes the watcher and SQLite.
   - Measured on Windows x64 before the image (Node 26.8.2, 71 corpus recipes): 81 MiB
     after startup, 118 MiB (peak 132 MiB) after 740 page requests. To measure again
     on the Pi.

## 12. Test data

The real corpus is 71 pt-PT recipe files (2026-11-09; 70 of them give ingredient lines). **Use the copy in the plugin's scratch vault:**
`<scratch-vault>`. Copy it into a local,
gitignored fixtures folder. **Never point Dishdown at the live vault
(`<live-vault>`).** It has no git history, so a bad write cannot be undone.

Parser baselines on the plugin, over 677 ingredient lines (re-measured 2026-08-09; 364 keys
after the 0.3.0 merge): 510 quantities parsed, 376 units recognised, 0 lines resolving to
`cup`, 0 lines resolving to `q.b.` as a unit, 364–365 distinct grocery keys. The ported
parser must match these over the same corpus before anything else is built on it. Lower key
counts are better (more spellings merged). Do not chase 100% on quantities or units:
`q.b.` lines have no amount by design, and `1 cebola` correctly has no unit.
