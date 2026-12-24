# Dishdown architecture

This page holds the rules that the code must keep, and the reasons for them. It is for
contributors. [`features.md`](features.md) describes what the app does for a user. Work
that is not done yet is tracked in GitHub issues.

A change that breaks a rule on this page needs an issue with the `needs-decision` label
first. When the decision is made, change this page in the same pull request as the code.

## Purpose

Dishdown is a self-hosted web app for recipes, dated meal plans and shopping lists. The
recipes are plain Markdown files on disk. It started as a standalone port of a personal
fork of the Obsidian plugin Recipe Box, without Obsidian.

Two requirements drive it:

1. **A condensed shopping list in European Portuguese.** A rule-based parser with a pt-PT
   vocabulary does this. Mealie's parser is an English-only CRF model, and Tandoor needs
   every food and unit alias entered by hand.
2. **Meal plans that adapt to a per-day schedule.** Each meal on each day can have a time
   window (`13h30~15h`) or "not at home". The window decides whether the meal happens at
   home and how much cooking fits. The plugin could not model this, because its plan was
   by weekday and not by date.

Requirement 1 was a prerequisite. Requirement 2 is the goal. Do not let parser polishing
replace work on the planner.

Names: use `dishdown` for everything functional (repository, package, image, container,
URL, PWA label). Use "Dishdown: Redom Kitchen" only for display. "Redom" is *(Re)stos de
(On)tem*, "yesterday's leftovers", and it is also the name of the leftovers feature.

## Constraints

- Self-hosted on a Raspberry Pi, in Docker, reached over a Tailscale network.
- A public open-source project: defaults and docs must work for strangers, not only for
  one household.
- Light on server resources, with a modern UI. The target is under 100 MiB resident at
  idle. Measure the container's memory before adding a dependency of real size.
- No synchronization with an Obsidian vault. Obsidian can edit the same files, and
  Dishdown follows those changes (see "Writes to notes").

## Stack

- **SvelteKit (latest major) with Svelte 5 and `adapter-node`.** One Node process serves
  the UI and the API. htmx was rejected: the domain code is TypeScript and must be reused,
  and the UI has much client state (scaling, timers, an offline shopping list).
- **npm workspaces:** `packages/core` (pure TypeScript, no framework, no DOM) and
  `apps/web` (SvelteKit). npm ships with Node, `actions/setup-node` and the Node image, so
  CI and the Dockerfile need no second tool.
- **Node 26**, pinned in `.nvmrc`, `package.json` `engines`, the Dockerfile and
  `engine-strict=true` in `.npmrc`. Bun as the runtime is ruled out: storage needs
  `node:sqlite`.
- **SQLite through the built-in `node:sqlite`.** No native modules at all: they are the
  most common cause of failed arm64 builds. Do not use `sharp` or `better-sqlite3`.
- **`apps/web` has no runtime `dependencies`.** `adapter-node` bundles everything else into
  `build/`, so the build runs alone with plain Node and the image has no `node_modules`.
- **Strict compiler flags in `packages/core`** (`noUncheckedIndexedAccess`,
  `verbatimModuleSyntax`). Ported plugin code is fixed with the smallest change that keeps
  its behaviour, confirmed by the ported tests and the corpus baselines.

## Data

```
/data
  recipes/**/*.md   the source of truth, one recipe per file
  images/           recipe images, cook photos (cooked/), imported images (imported/)
  trash/            deleted notes, as trash/<time>/<path>
  pantry.md         what the household has (#33), editable in any Markdown editor
  aisles.md         the household's aisle for an item (#137), editable in any Markdown editor
  dishdown.db       SQLite: meal plan, shopping list, settings, suggester modes, shares,
                    access tokens
  nutrition/        nutrition tables (<id>.json, #44) and mapping.json (confirmed
                    matches and the user's gram weights)
```

One volume (`/data`) is the full backup.

- **Recipes are Markdown files.** Dishdown reads RecipeMD (`---` dividers) and
  heading-based notes (`## Ingredients` / `## Instructions`). New notes are RecipeMD by
  default.
- **Cook history is in the recipe's frontmatter**, as a structured array. It belongs to
  the recipe and stays portable.
- **Plan, list, settings and shares are in SQLite.** One check-off is one small write, so
  two phones can check off items at the same time. Migrations are append-only: add a new
  one, never edit a shipped one.
- **The meal plan is dated.** Per-day attributes, such as a meal's time window, are plain
  columns. A meal type's default window (#64) is only a fallback for a day without its
  own row; `PlanStore` applies it in every read that answers windows (marked
  `inherited`), so the plan, suggestions, the feed and the API agree. A default is
  never "away", and nothing stores "no time this day".
- **The shopping list is never stored.** The database holds one row per contribution (a
  recipe line, a planned meal's line, or a manual item), and core derives the list on
  every read. The plugin stored quantities and subtracted them on removal, and that
  deleted `sal q.b.` when one of two recipes went.
- **Contribution rows follow their note** (#187). After a sync that added or changed a
  note, and at start, the rows of every recipe on the list and every planned meal on the
  list are computed again from the index, in one transaction with one notice; only rows
  that differ are written. Recipe rows keep the reader's selection and the factor of their
  rows: only the selected keys are recomputed, a line the edit added is not added, and a
  selected line whose key changed leaves the list. Planned meals take every line
  (`writeEntryRows`). Check-offs follow their key: a changed amount keeps its check, only
  a key new to the meal starts unchecked, and `pruneChecks` drops the checks, "buy anyway"
  and shop moves of keys that left. A note that is gone (deleted, in the trash, not
  readable) keeps its rows with their last amounts; a rename is followed by the relinker
  first. Every listed recipe is computed, not only the changed note, because a recipe
  reference (#36) takes the lines of another note.
- **The pantry is a note, applied when the list is read** (#33). `pantry.md` sits outside
  `recipes/`, so the recipe index never reads it. Its list items have the ingredient line
  shape and are parsed with the configured locale; headings only group them. Core's
  `applyPantry` matches by the name part of the grocery key: a line with no amount covers
  the item, an amount is subtracted when the units convert (the one conversion, see
  "Units": mass, volume, and the two crossed with the food's density), and otherwise the
  item is covered with a warning. Nothing about the pantry is stored on
  the list; only "buy anyway" is a row per key in SQLite, pruned with the check-offs. The
  app adds and removes one line at a time under "Writes to notes"; "Add checked to
  pantry" (#113) appends all its lines in one write (one lock turn, the file read inside
  it). A watch on the data
  folder, filtered to the file names (`pantry.md`, `aisles.md`), picks up outside edits;
  it is not recursive, because the database lives in the same folder.
- **Aisle overrides are a note, applied when the list is read** (#137). `aisles.md` has a
  `## Aisle` heading per aisle (level 2 or deeper) with the items under it; items outside
  such a heading are ignored. An item matches by its whole name (core `sameItemName`:
  case, accents and each word's regular plural folded), not by keyword; the first
  heading wins. Order on the list: a contribution's own category, then `aisles.md`, then
  the dictionary. "Move to aisle" (`setAisle`) removes the name's lines and adds one under
  the aisle's heading (added at the end when new), with the pantry's line edits and under
  "Writes to notes"; the item's dictionary aisle only removes the lines. Nothing about it
  is stored in SQLite.
- **Aisle order is explicit once arranged** (#145). With `aisleOrder: arranged` in the
  frontmatter of `aisles.md`, the list order is the note's heading order, then the
  locale's aisles the note lacks; without it, the locale's order, then the household's
  own aisles (core `aisleOrder`). "Other" is always last. "Arrange aisles"
  (`arrangeAisles`) moves whole sections (a heading of level 2 or deeper and its lines,
  with their bytes), adds empty headings for the other aisles, and refuses a note that
  ends inside a code block. One order for the household; each shop's order is that order
  filtered to its aisles (#138).
- **Shops are tags in `aisles.md`, an item's move to another shop is a row** (#138). One
  list; an aisle heading may end in a shop tag (`## Peixaria @Mercado`, split at the first
  `@` after a space, core `splitAisleHeading`), and the frontmatter `shops:` lists the
  shops, the first the default. A tag naming an unlisted shop still counts as a shop; an
  aisle name cannot contain `@`. An item's shop is derived at read time: its row in
  `grocery_shop` (key, shop), else its aisle's tag, else the default. A row is pruned with
  the check-offs when the key leaves the list, and `setShop` to the aisle's own shop
  deletes it, so a row is only a real move. "Arrange aisles" with shops rewrites only the
  heading lines whose tag changes, adds a heading for an aisle put in another shop that
  has none, and sets `shops:` with `setFrontmatterKeys`; removing a shop drops its tags,
  so its aisles go to the default.
- **No git auto-commit of `recipes/`.** Writes are atomic, and the `/data` backup is the
  safety net.

### Recipe note shape

The household's notes have this shape. New notes and imports produce it (#97), except
that the app adds no tag of its own:

```
---
tags:
  - Meat          # usually one of Meat / Fish / Vegan / Pasta / Sides / Dessert
source: <url>
image: <url>
servings: "4"     # quoted string, bare integer
prepTime: / cookTime: / totalTime:     # minutes, the configured names, when known
created: 2026-08-09 23:30              # new notes: the server's time zone (TZ)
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

- Tags are a block list under `tags:`. The app gives no tag by default and does not
  check the categories: they are normal tags (#45). The `Food` tag came from the Obsidian
  vault and was removed from the Pi's notes on 2026-11-29. The edit form writes the whole
  list through `FieldEdits.tags`: a tag that was stored keeps its form (`"#Food"`), new
  tags have no `#`, a `tag:` key merges into `tags:`, and an empty list removes the key.
- `*amount*` emphasis is part of RecipeMD. A writer splits the leading amount span and
  keeps both halves byte-identical. It never rebuilds the line from the parser output,
  because the parser canonicalises units. A new RecipeMD note gets the emphasis from
  core `emphasiseAmount`: a leading number in digits (a range or a fraction too), plus a
  recognised unit after it. A spelled-out number stays plain, and so does a line that
  would parse differently with the emphasis. The heading format keeps plain amounts.
- The built-in templates write only the body; core `buildRecipeNote` writes the
  frontmatter through `setFrontmatterKeys`, in the order above, and leaves out every
  key without a value. A custom template is written as it is.
- The notes heading is the locale's word (#185): `## Notas` in pt-PT, `## Notes` in en
  (`notesHeading` in the locale table, core `notesHeadingFor`). New notes, imports and the
  edit form write it. The edit form reads a notes section under any locale's word, case
  insensitive (`notesHeadingWords`), so a note in the other language keeps its notes; with
  two such headings, the first one is the section. There is no setting for the word.
- Sub-group headings inside a RecipeMD body are `###`. A level-2 heading ends the method.
  This differs from the RecipeMD spec, which has no notes section and treats everything
  after the second divider as instructions.

## Parser rules

Each rule was found through a wrong-amount bug. Each has tests; keep them.

- **The locale is a required argument** on every parse entry point. In the plugin the
  options defaulted to `{}`, so a call site that forgot them parsed English with no type
  error.
- **Vocabulary layers, highest precedence first:** user aliases, then the selected locale,
  then the built-in English table. A locale can suppress a base form: pt-PT suppresses
  `c`, because a lone `c.` is a *colher*, not a cup.
- **Size and preparation words are droppable qualifiers** (`média`, `grande`, `picada`,
  `em cubos`). They move into the note, so `cebola (picada)` and `cebola` merge on the
  list.
- **Variety words are identity and never merge** (`roxa`, `preta`, `branco`, `integral`,
  `doce`). The qualifier list is explicit, never derived from morphology.
- **Ambiguous words stay out:** `molho` (a bunch or a sauce), `grosso`/`fino` (`sal
  grosso` and `sal fino` are two products).
- **English qualifiers apply to the English locale only:** `to taste`, `to serve`, `for
  serving`, `as needed`, `small`, `medium`, `large`, `minced`, `grated`, `sliced`,
  `diced`, `finely`. `chopped` stays out: "chopped tomatoes" is a canned product.
- **Plain water is not shopping.** `water` and `água` go to the "other" category. Bottled
  water keeps its phrase (`sparkling water`, `água com gás`) in drinks.
- **Units, qualifiers and numerals are disjoint sets.** `q.b.` in two sets once put salt
  on the list twice.
- **A multiplier noun is a unit, never a numeral** (`dúzia`). A plural unit form never
  multiplies the amount (`2 dúzias` is a quantity of two).
- **A range word is the locale's, and only between digits** (#198). `to` counts in every
  locale; `a` counts in pt-PT, with spaces around it and a number that is not smaller
  after it (`2 a 3 dentes`). A spelled-out number never starts or ends a range. A
  rewritten line gets a hyphen (`4-6 dentes`).
- **A separator is a decimal mark, except for thousands of `g`, `mg` and `ml`** (#197).
  `.` and `,` both divide a decimal in every locale. Before one of those three units, the
  separator that is not the locale's decimal mark groups thousands when 1 to 3 digits
  (no leading 0) stand before it and exactly 3 after: `1.000 g` is 1000 g in pt-PT and 1 g
  in en. `1.500 kg` stays 1.5 kg. So the app never writes exactly three decimals from 1 g,
  1 mg or 1 ml (`formatStoredQuantity`).
- **A line with two amounts stays one ingredient** (`6 ovos + 2 gemas`, issue #1): one
  grocery key, with the second amount in the name. Scaling changes every amount after
  `+`, or after the locale's `e` / `and` when a digit follows, so `sal e pimenta` is not
  touched (`recipe-export/scale-name-amounts.ts`). The parse does not change. The key is
  made from the unscaled name, so a scale never splits an item; the list's name shows the
  scaled amount, and merged rows add up their second amounts when the rest of the name is
  the same.
- **A recipe reference is a whole-name wiki-link with no unit** (#36). `[[X]]` is one
  batch, `*½* [[X]]` half of one; the parser sets `recipeRef` and leaves the name and
  key as they were. A unit needs a yield the notes do not have, so `*150 g* [[X]]` stays
  a normal line. Core expands references with a resolver the caller gives
  (`expandRecipeRefs`): a sub-recipe is one batch as written (its multiplier is not
  applied), the batches multiply down the chain, and the depth limit is 4. A target that
  does not resolve to exactly one note (by path, else by unique file name; no title
  fallback), or a note already on the path, keeps the line. Expanded rows are stored as
  rows of the parent contribution. A share view never expands, so it does not show the
  contents of other notes.
- **Grocery categories match whole words** on folded text (no accents, no hyphens), with
  plurals. Never substrings: `alecrim` once matched "ale" and went to Alcohol.
- **CRLF.** 26 of the 71 corpus notes are CRLF. Every parser and writer fixture set has a
  CRLF case.
- **`\b` after an accented character fails** under the `u` flag. Use a lookahead.

## Writes to notes

Obsidian or a sync tool can change a note at any time. Every write assumes that.

- **Change only what changed.** Frontmatter keys are replaced line by line, and new keys
  go at the end of the block. Do not re-serialise the whole block: the `yaml` package
  changes 2 of the 71 corpus blocks. A section edit rewrites only its section.
- **Check before writing.** A section edit is compared with the snapshot the page loaded
  and answers "conflict" when it differs. A whole-file save and a delete check the
  SHA-256 of the file the page loaded.
- **In-place rewrites are fence-aware.** A heading inside a code block once made the
  plugin rewrite the wrong line. Reads may stay fence-blind.
- **Atomic, and one at a time per note.** A write goes to a temp file whose name starts
  with "." and is then renamed. Every write to a note (editor, cook history, rename,
  delete) runs in one per-note queue.
- **Nothing is erased without a second step.** A delete moves the note to
  `trash/<stamp>/<path>`. A create never overwrites a note. A restore from the trash
  (#129) is a create at the note's old path; when that is taken, it is a create at
  `Name (2)`, `Name (3)`, ... with the `# Title` heading renamed by the rule below, and
  the plan, the list and shares keep pointing at the old path. Only "Delete forever" and
  "Empty trash" on `/settings`, each confirmed with a second click, erase a note. They
  also erase the files in `images/` that an erased note names (its file name as a whole
  word, any case, plain or URL-encoded) and no other note names (anywhere in its text,
  in `recipes/` or still in the trash). When one of those notes cannot be read, no image
  is erased (#194). Files beside the notes in `recipes/` are never erased. A trash entry
  runs in the per-note queue under its own key.
- **"Take from the pantry" rewrites amounts in place** (#132). Core `planPantryUse` pairs
  the recipe's lines (from the index at the scale cooked, never from the client) with the
  pantry lines of their name that have an amount and whose amount comes before the name;
  `takeFromPantry` writes only those lines: the amount again in the line's own unit
  (marker, checkbox, emphasis and every other word kept, also a qualifier or a note before
  the name, #218), or the whole line removed at zero. An amount
  that is stored is never rounded for display (#196, core `formatStoredQuantity`). The plan is
  made again inside the write's turn, and a kept row whose line text differs is a
  conflict. The undo keeps the text before and after in memory (30 s, lost on a restart)
  and writes the text before only while the file is still the text after.
- **A rename renames the title heading too** (#93). The page takes the title from the file
  name and hides the `# Title` heading that matches it. In the same turn as the move, the
  rename rewrites that heading's text (core `renameTitleHeading`): the first heading that
  matches the old title by the page's rule, only at level 1, never inside a code block or
  the frontmatter. The rest of the note keeps its bytes. Any other heading stays.
- **A rename can update links in other notes** (#127). With "Update links in other notes"
  (checked by default; the edit page shows the count first, `GET /api/recipes/<slug>/links`),
  every `.md` in the data folder except `trash/` and hidden files is scanned. Core
  `planRenameLinks` finds `[[Name]]`, `[[Name|alias]]`, `[[Name#heading]]`, `[[Folder/Name]]`,
  `![[...]]` and `[text](Name.md)` (URL-encoded or `<...>`), not in a fenced block or an
  inline code span, and rewrites only the file name: alias, heading, `.md`, folder part and
  encoding style stay. Only the lines with such a link change; line endings stay.
  Resolution (paths relative to the data folder, compared without case, NFC):
  - A link path, without `.md`, names the note whose path is the link path or ends in
    `/` + the link path. `./` and `../` are relative to the note that holds the link.
  - Exactly one such note: the link names it. Several: the link is ambiguous. It stays as
    it is and is listed on the edit page, because which of them Obsidian opens is not
    documented (its `getFirstLinkpathDest` tie-break). This is the one point where the
    #127 decision ("resolve as Obsidian does") is not met; see the issue.
  - When the new name alone would name two notes, the rewrite adds folders from the
    renamed note's path until it names one.
  - Cases (`packages/core/tests/note-write/rename-links.test.ts`): `[[molho HOLANDÊS]]`,
    `[[recipes/Molho holandês]]` and `[[/recipes/Molho holandês]]` name
    `recipes/Molho holandês.md`; `[[Arroz doce]]` with `recipes/Arroz doce.md` and
    `recipes/Sobremesas/Arroz doce.md` is ambiguous, `[[Sobremesas/Arroz doce]]` is not;
    `[[doce]]` and `[[emesas/Arroz doce]]` name nothing; `[[../Arroz doce]]` from
    `recipes/Sobremesas/` names `recipes/Arroz doce.md`.
  The renamed note's links to itself change in the rename's own turn. Every other note is
  written after that turn, each in its own per-note queue (a recipe through the recipe
  store, any other note through `writeDataNote`), and only while its text is still the
  scanned text; one that changed is skipped and named on the page.
- **References follow renames.** A rename in Dishdown rewrites `recipe_path` in every table
  that holds one. A note renamed outside Dishdown is followed when exactly one
  unreferenced note has the missing note's SHA-256. Nothing is matched by title.

## Units

Issue #130. Core: `packages/core/src/units/`.

- **One conversion for the whole app.** `measures.ts` has the size of every mass and
  volume unit the parser gives (`cup` is the US customary cup, `chávena` 240 ml; `copo`
  has no size). `densities.ts` has the density table: grams per US cup from the household
  measures of USDA SR Legacy, with the NDB number of each food, and a `weighed` flag (how a
  metric cook measures it). The household's gram weights per ml in `mapping.json` override
  the table for their key. The nutrition estimate (`gramsOf`), the pantry (`applyPantry`)
  and the unit display all read these, so "1 cup flour" has one weight everywhere.
- **The display setting is per device**, in the cookie `dishdown-units`: as written (the
  default), metric or US. It changes what the recipe page, cook mode, print, share pages
  and the list show, never a note: the edit form shows the stored text. API v1 answers
  as written.
- **Display rules** (`displayAmount`): convert after scaling, so the unit fits the size
  (g or kg). Spoons, counts, `copo` and unknown units stay as written in both systems. In
  metric, a US volume of a weighed food becomes grams and any other volume millilitres. In
  US, grams of a weighed food become cups and other grams ounces or pounds; millilitres
  become teaspoons, tablespoons or cups. A pt-PT recipe gets its own words (`chávena`,
  `c. sopa`). A second measure in the target system is used as written. Temperatures in
  steps change between °C and °F (`displayTemperatures`); text that already gives the
  target scale stays.
- **The list merges one item in any unit of its mass or volume.** The unit part of the
  grocery key is `mergeUnit`: "g" for every mass unit, "ml" for every volume unit except
  the spoons, else the unit. `addAmounts` keeps one unit as written, except that a sum in
  `g` or `ml` of 1000 or more shows as `kg` or `l` (#167; `kg` + `kg` stays `kg`); two
  units add up in grams or millilitres (kilograms or litres from 1000), never with a
  density, and the
  sources follow the item's unit. Migration 13 re-keyed the stored rows once, which reset
  the check-offs, "buy anyway" rows and shop moves of those keys; `GroceryStore.apply`
  reads a key from before (`currentItemKey`), so an old page or a queued op still works.
  The rows keep the unit as written.
- **Densities reach the browser per request**, keyed by ingredient name, beside the
  cached recipe view, because the household's weights can change.
- The import still converts US measures to metric once (#37), with its own rounding and
  no density table, so the baselines do not move.

## Nutrition estimates

Issue #44. Core: `packages/core/src/nutrition/`. Converter: `npm run nutrition:convert`.

- **One nutrient definition for every source.** Energy is always recalculated from the
  macros with the EU 1169/2011 factors (4 carbohydrate, 4 protein, 9 fat, 2 fibre), never
  read from the table. Carbohydrate is available carbohydrate (USDA: 1005 − 1079, not
  below 0). Protein is N × 6.25 (CIQUAL: the "crude" column, not the Jones factors). Salt
  is given, else sodium × 2.5. Alcohol, polyols and organic acids are not counted, so
  drinks with alcohol read low.
- **Grams come from the one conversion** ("Units"): mass units directly, a volume with
  the food's density (the household's weight per ml, then the table), a count with a
  weight for that name and unit.
- **Unknown is not zero.** `-`, an empty cell and a missing USDA row are null; `traces`
  and `< x` are 0. An estimate counts only lines with an amount, grams and a food; it
  lists every other line, and names the nutrients that a counted line does not have.
- **Shipped and converter-only sources, because of the licences.** USDA SR Legacy (CC0) is
  shipped as `apps/web/src/lib/server/nutrition/data/usda-sr.json`, made by the converter
  from a pinned file (`SOURCES.md` has the checksums). INSA is "all rights reserved":
  converter only, on the user's own download, and its attribution line with the version
  is shown wherever its data is shown. CIQUAL (CC BY 4.0 on Zenodo) is converter only
  until its licence is confirmed on an official ANSES page.
- **Tables are loaded only for an estimate or a search**, never at startup: SR Legacy is
  about 1.7 MB, and the memory target is 100 MiB idle. A parsed table is kept, and all
  kept tables are dropped 10 minutes after the last use (one unref'd timer). /settings
  reads each file once and keeps only a small summary (title, version, food count) by
  path, size and mtime. The shipped file is read with `fs`, never imported: a module
  import never unloads. In the build, a Vite plugin copies it to
  `build/server/nutrition/` and points its URL there.
- **Storage.** Every `<data>/nutrition/<id>.json` (id `[a-z0-9][a-z0-9-]{0,39}`) except
  `mapping.json` is a table. A data-folder file with the id of a shipped table is used in
  its place; one that does not validate is not loaded, is listed on /settings with its
  reason, and the shipped table is used. `mapping.json` holds at most one food per
  (key, source), by the name part of the grocery key, and the user's gram weights. It is
  written like a note (one queue, read again inside the turn, temp file and rename); a
  file that does not validate is never overwritten, and an estimate then uses no matches
  and no user weights. The source order is the `app_setting` `nutrition.sources`, a JSON
  array of the enabled ids; unset, every table is enabled in the order insa, ciqual,
  usda-sr, then the rest by id.
- **Match resolution.** A key uses the first enabled source, in order, for which
  mapping.json has a food for that key and the table still has that food id. Nothing is
  matched without the user: the estimate proposes candidates by name, and the user
  confirms one. Confirming a food removes the key's foods of the enabled sources before
  it, so the food chosen last is the one that counts (#225); foods of later sources and of
  sources that are off stay. The estimate is never written to a note; the edit form's normal save
  writes the values the user takes.
- **The plan totals read only saved values** (#133). Each day's line and the week's
  daily average add the per-serving `calories`, `protein`, `fat` and `carbs` from the
  notes' frontmatter, one serving per dated meal, with the same key lookup as the edit
  form (`readSavedNutrition`). They never run the estimate, so the plan page loads no
  table.
- **The converter calls core.** The script only reads, unzips and writes; the readers and
  the normalisers are in core with their tests. Node loads them by type stripping, so the
  files in `nutrition/` import each other with a `.ts` extension.

## Feature toggles

Issue #124. The household turns whole features off on `/settings`: Meal plan, Shopping
list, Pantry, Nutrition, Cook history, Suggestions, Share links and AI import. Recipes are
always on.

- **One household setting, never per device.** The `app_setting` row `features.off` is a
  JSON array of the features whose own setting is off. Unset, invalid or unknown ids mean
  "on", so an update changes nothing and a new feature starts on.
- **Off is enforced on the server, not only hidden.** The ids, their needs and the path map
  are in `lib/feature-types.ts`. `handle` answers 404 for an endpoint of a feature that is
  off (a JSON 404 with code `featureOff` on `/api/v1/`, the feed headers on `/feed/`). The
  page routes of a feature (`/plan`, `/list`, `/pantry`, `/s/<token>`) throw a 404 in
  their own load, so the app's error page renders and `__data.json` is covered. MCP
  lists only the tools of features that are on, and answers a call of another tool as an
  unknown tool. Ops that live in another feature's route (pantry ops on `/api/list`, the
  AI branch of `/api/import`) are refused in that route.
- **Needs.** The Pantry needs the List; Suggestions need the Plan. A feature works only when
  its own setting and all its needs are on. Each own setting is kept, so turning the List
  on again restores the Pantry's.
- **Off has no effect, not only no UI.** With the Pantry off, the list is not adjusted by
  `pantry.md`, and Suggest (#131) scores without the pantry-coverage rule and leaves out
  the modes in core's `PANTRY_MODE_IDS`; the editor does not see those rules, and a save
  keeps them in the stored mode. Rows already on the list from the plan stay when the Plan is off.
- **Off never deletes data.** `pantry.md`, the plan, the list, shares and tokens stay, and
  come back when the feature is on again.
- **The worker drops a page that answers 404.** A saved copy of a page of a feature that is
  off is deleted on the next network answer, and `/api/offline-pages` leaves those pages
  out.

## Authentication

One environment variable, `DISHDOWN_AUTH`, selects the mode. All auth is in one
`handle` in `hooks.server.ts`, so a new mode is one branch.

| Mode | Behaviour |
| --- | --- |
| `none` (default) | No login. For use behind Tailscale. |
| `basic` | One shared scrypt-hashed password, any user name, no user id. Needs HTTPS. |
| `header` | Trusts a user header (default `Tailscale-User-Login`) from a trusted proxy. |

- **`header` mode never trusts a header from any client.** The request must come from an
  address in `DISHDOWN_TRUSTED_PROXIES`, checked on the socket address. Never use
  `X-Forwarded-For`, `getClientAddress()` or adapter-node's `ADDRESS_HEADER`: a client
  can send those.
- **No lockout in `basic` mode.** Behind a proxy every client has the proxy's address, so
  a lockout would lock out the household. A wrong password answers after 1 s.
- **Share links and `/health` need no login.** A share link has a kind (#140, migration
  15): a recipe, the shopping list or this week's plan. Every kind leaves out the cook
  history, ratings, the notes' paths and slugs, and the household's user names, and opens
  no way into the rest of the app (`shared-pages.ts`).
  - A **recipe** link exposes one recipe and only the images it refers to.
  - A **list** link exposes the list as the household buys it: items the pantry covers
    are left out, a partly covered item shows the rest, and a link made for one shop
    (#138) shows only that shop's items. It is the first write without a login: the
    visitor checks items off and on (`POST /s/<token>/list`, a state, never a toggle),
    only items the link shows, and the check-off records the link's label, else
    "share", as the user. Live through `/s/<token>/list/events`. No adds, edits or
    removals.
  - A **plan** link exposes a rolling "this week", Monday to Sunday by the server's date.
    A meal with a recipe opens it read-only under the same token, `/s/<token>/r/<id>`,
    where the id is a hash of the token and the path (`planRecipeId`), so the path stays
    private. The link grants only the recipes (and their images) of this week's meals:
    a meal moved out of the week takes its recipe out of the link. No recipe link is
    made for them.
  - Expiry (1, 7, 30 days or never) and revoke on `/settings` are the same for every
    kind. A list link also needs the Shopping list on, a plan link the Meal plan (#124);
    off, every route of the link answers 404 until the feature is on again. A share page
    queues nothing offline: the layout and the worker skip `/s/`.
- **Access tokens** (`access_token`, one table with a scope per token) work in all three
  modes, also in `header` mode without a trusted proxy: the token is the credential. The
  check is in the one `handle`. A token opens only its own scope: `plan:feed` opens only
  `/feed/<token>.ics` (the token is in the path, stored plain so `/settings` can show the
  address again), and `api` only `/api/v1/` and `/mcp` (`Authorization: Bearer`, stored
  as a SHA-256, shown once). Every token is found by its SHA-256. An unknown, revoked or
  wrong-scope token on `/feed/` gets a 404, and on an API path a 401. Revoke deletes the
  row. The service worker never handles `/feed/`, `/api/v1/` or `/mcp`.
- **`/api/v1/` and `/mcp` take only an `api` token,** in every mode, also in `none`. A
  login or a proxy header does not open them, so a page on another site cannot use a
  browser's session against them. A change made with a token records the token name as
  the user id. The internal `/api/...` routes stay for the app's own pages.
- **An `api` token reads, or reads and writes** (`access_token.can_write`, #125). `handle`
  refuses every non-read method on `/api/v1/` for a read token with a JSON 403
  (`readOnlyToken`), and `apiRoute` checks again. `/mcp` is always a POST, so `mcp.ts`
  decides per tool: a read token sees only tools with `readOnlyHint`, and a write tool
  answers a tool error. A new write tool must set `readOnlyHint: false`. Tokens from
  before migration 14 can write.
- **The API is a contract** (`docs/api.md`). The REST routes and the MCP tools call the
  same functions (`lib/server/api-v1.ts`), never each other over HTTP. A breaking change
  needs a new version path.
- **Recipes in the API** (#125) are read only, have no feature toggle, and carry Markdown
  as written in the note. Like a share link, an answer leaves out the note's path, the
  cook history and ratings.
- **MCP is hand-written** (`lib/server/mcp.ts`): stateless Streamable HTTP, JSON answers,
  tools only. The MCP SDK with zod added about 25 MB of resident memory in a measurement
  (#40), a quarter of the idle target.
- **No framing by another site.** `handle` adds `X-Frame-Options: SAMEORIGIN`,
  `frame-ancestors 'self'` and `nosniff` to every answer (#81): in `basic` mode the browser
  keeps the login, so a framed page would be signed in. A route's own CSP is kept.
- **Images are `private` in caches,** never `public`: under `basic` auth, `public` lets a
  shared cache keep a response to a request with `Authorization`.
- **Check-offs and cook history keep a user id** when the mode has one.
- **Two roles: full and read-only** (#139). `basic`: an optional second password
  (`DISHDOWN_BASIC_READ_ONLY_PASSWORD_HASH`) signs in as read-only; the full password is
  tried first. `header`: `DISHDOWN_READ_ONLY_USERS` lists the proxy users that are
  read-only, compared without case, so a difference in case never gives more rights. A
  role setting of another mode stops the server. A read-only request sees the recipes, the
  plan and the list, and checks off list items; `handle` refuses every other change with a
  JSON 403 (`readOnlyUser`) before a route runs (`role-guard.ts`), so a new write route is
  refused until it is listed. The list and nutrition routes take a POST for some ops and
  check the op themselves (`check`; `estimate`). A read-only request can neither see nor
  make nor revoke share links and tokens: both give more rights than the role, so
  `/api/shares` and `/api/tokens` refuse it also for reading, and the page loads leave the
  addresses out. API and feed tokens keep their own rights; a public path counts as
  read-only. The offline queue drops an op refused with `readOnlyUser`, and a change of
  role on a device counts as a change of user (its saved pages and queue go).
- **`handle` decides on the path as SvelteKit matches it.** Kit decodes a path before it
  picks a route, so every check in `handle` uses `routePath` (`route-path.ts`), never the raw
  `event.url.pathname`: `/%61pi/tokens` is `/api/tokens`.
- **One household.** Multiple households and `oidc` are not built.

## Efficiency and offline

- **Parse once.** At startup every recipe is parsed into an in-memory index. A file
  watcher reparses only the changed file. A note that fails to parse waits for its next
  change. A note that cannot be read (permission, lock) is read again on every sync,
  because the fix changes neither its mtime nor its size. A folder listing during which
  something disappears is made again (`listFiles`). A cleanup that deletes files uses the
  strict listing, which throws when it stays incomplete. A failed image scan keeps the
  previous images and does not stop the recipe part of the sync.
- **Render on the server.** Only the interactive parts run on the client.
- **Images are resized in the browser** before upload. The server does not resize.
- **A service worker** caches the app, the recipes, the list and the plan. Offline
  check-offs, typed items, recipe adds and planned ranges are queued on the device and
  sent later, in order. A check-off sets a state, so a resend is harmless. A typed item
  (#112) keeps its request id in the queue, and the server skips an id it applied
  before, so a resend does not add it twice. A recipe add (`setRecipe`) and a planned
  range (plan `addToList`) are sets on the server: they replace the rows of the recipe
  or of each planned meal, so a resend adds nothing twice (#135). A late send uses the
  state of that moment: a range sends the meals planned at send time. The list page
  sends the queue; the layout also sends it on every other page (not `/s/`) on mount,
  after each navigation and when the connection returns. Plan changes and pantry lines are
  queued too (#136, see "Offline"); list removals need a connection. The queue's storage
  key changes with each new kind (see "Offline"): a page of an older version would drop
  the kinds it does not know when it writes the queue back. The editor pages are never
  cached.
- **A service worker update waits.** The worker does not call `skipWaiting()` in
  `install`. The layout shows "A new version is ready" with a Reload button when a
  worker is waiting and the page has a controller. The button posts
  `{ type: 'skip-waiting' }`, and the page reloads on `controllerchange`. There is no
  silent update, so an edit or cook mode is not cut off (#98).
- **Live updates use Server-Sent Events**, not WebSockets.

## Offline

Issue #136. What the device queues while it has no connection, and how a late send stays
safe. The list's own kinds are in "Efficiency and offline".

- **One queue, sent in order.** Check-offs, typed items, recipe adds, planned ranges,
  plan changes and pantry lines are one queue, `dishdown.list.queue.v4`, sent in the
  order they were made, so "Add days to list" sends the meals added offline before it.
  v3, else v2, else v1, is read once when v4 is absent, and every older key is removed on
  write. A change of user or role removes every version.
- **Recipe edits stay online.** The edit form, "Edit as Markdown", New recipe, rename,
  delete and cook history need a connection: a recipe is large, and Obsidian or a sync
  tool can change it meanwhile. If a later issue queues them: on a conflict the server
  keeps its version and saves the queued text as a copy (`Name (conflict <date>).md`);
  nothing is lost and the user merges by hand.
- **Plan changes that are queued:** a meal's add (`addEntry`, with its request id),
  move, scale, removal and leftovers portions (`moveEntry`, `setScale`, `removeEntry`,
  `setRedom`), a day's windows (`setWindow`, `setWindows`) and `copyWeek` (request id).
  Each is a set or carries a request id, so a resend changes nothing twice. A change of a
  meal added offline changes its queued add, and its removal drops the queued add; a
  later change of the same meal and field replaces the earlier one. A meal that is gone
  when the change arrives (`mealGone`) is refused and reported. Meal type changes
  (add, rename, order, remove, default window, leftovers) stay online: the order moves
  by one place, which a resend would repeat.
- **Pantry changes are line-based**, because Obsidian can edit `pantry.md` meanwhile. The
  pantry page's add appends its line and keeps a request id; the server claims it inside
  the note's turn and skips an id it applied before (as typed items do, #112), and frees
  it when the write fails. Its group heading is found by its text where it is now (core
  `findPantryGroup`); when no heading has that text, the line goes to the items without a
  group, so the add is never lost. A remove deletes the line only if the same text is
  still in the file: at its index, else the nearest line with that text, never inside a
  code block (core `removePantryLineByText`); otherwise it is a conflict, skipped and
  reported. Online removes follow the same rule. Each write still follows "Writes to
  notes": note lock, file read inside the turn, temp file and rename. The list's "Add to
  pantry" is queued too (it skips a name that has a staple); amount changes, moves, groups,
  the Markdown editor and the list's "Remove from pantry" need a connection.
- **A refusal is reported, never retried.** An op the server read and refused (400, 404,
  409, 422, and a 403 with the code `readOnlyUser`, #139) is dropped from the queue and the
  page says which changes were not saved. A feature that is off (#124) answers a JSON 404
  (`featureOff`), so its queued ops are refused that way. Any other failure (no answer, a
  login page, 5xx) keeps the op for the next send.
- **What the page shows meanwhile.** The plan and the pantry page show the server's data
  (or the saved copy) with the queued changes applied on top, and mark what is not sent
  yet, as the list does for its adds. The worker saves `/pantry` with the list and the
  plan.
- **Share pages queue nothing.** The layout skips `/s/` (#140).

## Deployment

- The image is built in GitHub Actions for `linux/amd64` and `linux/arm64` and pushed to
  `ghcr.io/ophionos/dishdown`. The Pi only pulls.
- The base is `node:<version>-slim` (Debian, glibc), not Alpine.
- `compose.yaml`: one service, one `/data` volume, `mem_limit: 256m`,
  `--max-old-space-size=160`, and the image's `HEALTHCHECK` on `/health`.
- Bind to localhost or a private Docker network, and publish with `tailscale serve`.
  That is also what makes `header` mode safe.
- No workflow publishes on a tag. A versioned image comes from a manual run of
  `image.yml`, which then creates the tag `v<version>` and the GitHub release (#29).
  The run stops before the build when the version is not the one in `package.json`, or
  when the tag exists. A release is created only after its image is pushed.

## Decisions that differ from the plugin

- **Dates in suggester rules score as day numbers**, so a later date is a higher value.
  The plugin scored "days since today", which reversed every date rule.
- **The structured editor edits RecipeMD notes.** The plugin refused their ingredients and
  steps, and 69 of the 71 corpus notes are RecipeMD.
- **Import uses Dishdown's own schema.org reader** (JSON-LD, then microdata), plus per-site
  rules for Portuguese sites, then a plain-text fallback. `recipe-scrapers` resolved 1 of
  6 Portuguese domains in the corpus.
- **The import fetch is guarded:** `http` and `https` only, no loopback, private or
  link-local address (also after a redirect, and no 6to4 or NAT64 address that can embed
  one), 15 s and 5 MB.
- **A page or a pasted text is read in a process of its own** with a limit of 10 s and
  256 MB of heap, one at a time. A worker thread's memory limit did not hold when measured. Reading is synchronous, and a hostile page of a few hundred KB can hold
  `cheerio` for minutes: on the main thread that stopped the server for everyone. The
  limit is what protects the server, not a list of known bad pages.
- **Dishdown does not write the plugin's `## Cook History` body section.** When a note
  has frontmatter history, the page hides that section. The file keeps it.

## Test data

The real corpus is 71 pt-PT recipe notes (70 of them have ingredient lines, 677 lines in
all). A copy goes in `fixtures/corpus/` (gitignored). Never point Dishdown at a live
Obsidian vault without a backup: a bad write cannot be undone.

`npm run baselines` checks the parser over the corpus. The plugin's numbers, which the
port must keep: 510 quantities parsed, 376 units recognised, 0 lines resolving to `cup`,
0 lines resolving to `q.b.` as a unit, 364 distinct grocery keys. A lower key count is
better (more spellings merged). Do not chase 100% on quantities or units: `q.b.` lines
have no amount by design, and `1 cebola` correctly has no unit. The same run checks that
an unchanged save of every note gives the same bytes.

Saved pages of recipe sites go in `fixtures/pages/` (gitignored: they are other people's
content). Each per-site import rule also has a small hand-made page in
`apps/web/src/lib/server/import/fixtures/`, so the rule is tested in every run. Tests
that need a gitignored folder skip with a warning when it is missing.

## Licence

Dishdown is AGPL-3.0-only. The plugin's code is GPL-3.0-or-later; GPL v3 §13 allows the
combination. The upstream notice is kept in `THIRD_PARTY_NOTICES` and in the headers of
the copied files.
