# packages/core

Pure TypeScript domain code: no framework, no DOM lib, no `URL` global, no Node APIs.
`apps/web` consumes it from source (`exports` point at `src/index.ts`). The rules this code
must keep are in `docs/architecture.md` ("Parser rules", "Writes to notes").

Much of it is a port of the plugin at `<plugin-repo>` (branch `merge/upstream-0.3.0`,
`d5c46b3`), without Obsidian. When a module is a port, compare with the plugin before you
change its behaviour. The plugin repository is read-only.

## Map

| Folder | What | Notes |
| --- | --- | --- |
| `src/parser/` | Ingredient parsing, quantities, vocabulary, RecipeMD and heading readers | The plugin's `src/parser/`. Locales in `parser/locales/` |
| `src/frontmatter.ts` | Reads frontmatter with `yaml` (core's only runtime dependency) | Replaces Obsidian's metadata cache. `frontmatterTags` removes a leading `#` |
| `src/settings/`, `src/types.ts` | Only the settings and types the ported code reads | |
| `src/recipe-export/` | `rescaleIngredientLine` | |
| `src/grocery/` | `consolidateGrocery`, `categorize`, `staples.ts`, `pantry.ts` (#33), `recipe-refs.ts` (`expandRecipeRefs`, #36) | pt-PT names and keywords in `category-dictionary-pt.ts` |
| `src/timer/`, `src/gallery/` | Duration and gallery maths for the client | |
| `src/nutrition/` | Food tables, the converter's readers, `grams.ts`, `match.ts`, `estimate.ts` (#44) | See "Nutrition" below |
| `src/units/` | Unit sizes, the density table, `convertQuantity`, `displayAmount`, `displayTemperatures` (#130) | See "Units" below |
| `src/plan/` | `plan-dates.ts`, `time-window.ts` (`fitTimeWindow`, `mealFactor`, `mealPortions`) | |
| `src/note-write/` | `setFrontmatterKeys` | |
| `src/cook-history/` | Cook history entries in frontmatter | |
| `src/suggester/`, `src/discovery/` | `suggestRecipes`, `buildInfoFacts`, `discoverFieldTypes` | |
| `src/recipe-edit/` | Section edits with conflict checks | |
| `src/importer/` | Text parser, social meta, `schema-recipe.ts`, `file-import/` | |

Tests are in `tests/`, mirroring `src/`. `tests/corpus/` runs only with `npm run baselines`.

## Parser and locales

- Every parse entry point takes a required locale. `DEFAULT_SETTINGS` has no
  `recipeLocale`: spread it and add one.
- `formatScaledIngredient`, `scaledAmountText` and `formatGroceryAmount` take a required
  locale too. Units have a display plural in `parser/locales/unit-plurals.ts` (spelled-out
  units per locale over an English base; abbreviations have none). The canonical unit stays
  the grocery key.
- `formatQuantity` never shows `2/2` or `0/2` (1.97 once gave "1 2/2").
- English qualifiers are in `parser/locales/en-qualifiers.ts`, used only by
  `compileQualifierTable("en")`, so the pt-PT baselines do not move.
- Times: `parser/duration-minutes.ts`. The web forms write minutes with
  `minutesFromText`; `readRecipeMeta` reads a note's time with `toMinutes`, so "1h30",
  "1:30" (hours, not the timer's min:s), "1,5 h", "PT1H30M" and "1 hora e 30" are minutes.
  Text with no duration falls back to its first number, as `toNumber` did.
- Changes to the vocabulary, the locale layers, or anything that moves the baselines stay
  in the main session. Run `pwsh ~/.claude/tools/gate.ps1 parser` and compare with
  `docs/architecture.md` "Test data".

## Grocery

- `categorize(name, { locale })` throws for an unknown locale. `npm run baselines` reports
  the keys in "Outros" by name, with a ratchet. A low count is not correctness: review the
  per-category list when you change the table.
- `staples.ts` (`isStapleLine`, `stapleKeys`): a built-in per-locale table (salt, pepper,
  water, oil, "q.b."); it throws for an unknown locale. The "Add to list" dialog and the
  suggester's pantry coverage (#131) use it. It is not the pantry.
- `pantry.ts` (#33): reads the household's `pantry.md` (`parsePantry`), matches it against
  list items (`applyPantry`, by the name part of the key; units convert with
  `convertQuantity`, and its required 4th argument is the household's gram weights),
  and edits it as text (`appendPantryLine`, `removePantryLine`: fence-aware, line
  endings kept, only the one line changes).
- `pantry-use.ts` (#132): `planPantryUse` (one row per ingredient and pantry line; the
  rest of an amount passes to the next line of the name; `take`/`left` null when units do
  not convert), `pantryUseEdits` (kept rows → one edit per line). The writer
  `takeFromPantry` and `canSetPantryAmount` are in `pantry-edit.ts`; the new amount is
  `scaledAmountText` at `left / quantity`, decimals localised.
- `aisles.ts` (#137): `parseAisles`, `aisleOverrideFor`, `setItemAisle` (composes the
  pantry's line edits). Matching is `sameItemName` in `category-match.ts`: whole name,
  each word's plural folded with the dictionary's `wordPattern`, tried both ways.
  `consolidateGrocery` takes `aisles` and `aisleOrder` in its options. #145 adds
  `aisleOrder` (the list order, "Other" last) and `arrangeAisles` (moves whole sections,
  sets `aisleOrder: arranged`). #138 adds shops: `splitAisleHeading` (`## Peixaria
  @Mercado`), `AislesNote.shops` (frontmatter `shops:` then tags) and `aisleShops`,
  `shopOfAisle`, and `arrangeAisles`' optional `ShopPlan` (rewrites only changed tags).

## Units

The rules are in `docs/architecture.md` "Units".

- `measures.ts`: `MASS_G`, `VOLUME_ML`, `measureOf`, `mergeUnit`. `grams.ts` and the
  pantry read these; do not add a second unit table.
- `mergeUnit` is the unit part of `ingredientKey`. Migration 13 in `apps/web` copies its
  lists: a change to `MASS_G`, `VOLUME_ML` or `SPOON_UNITS` changes stored keys and needs
  a new migration. `addAmounts` (`grocery-list.ts`) adds two amounts of one key.
- `densities.ts`: `DENSITIES` (grams per US cup, USDA SR Legacy, NDB number in `source`),
  `densityOf(name, overrides)`, `foodKey`. Each key has a test that parses a real line in
  its locale; a key the parser cannot give (a qualifier such as "ralado" is dropped) is
  left out.
- `convert.ts`: `convertQuantity`, `displayAmount` (null means "as written"),
  `displayTemperatures`, `parseUnitSystem`. The formatters (`scaledAmountText`,
  `formatScaledIngredient`, `formatGroceryAmount`) take an optional `units`.
- The browser imports `convert.ts` and `measures.ts`; `densities.ts` pulls in the parser's
  key cleaning, so the server computes densities.

## Nutrition

The rules are in `docs/architecture.md` "Nutrition estimates".

- `types.ts`: `NutritionTable` (format 1) of `NutritionFood` with `per100g` values; null
  is unknown. `values.ts`: `parseNutrientValue`, `energyFromMacros` (EU factors),
  `roundStored` (3 decimals).
- `normalise.ts`: one row per source (`normaliseInsaRow`, `normaliseCiqualRow`,
  `normaliseUsdaSrFood`) and `rawFromName`. Headers match by a normalised prefix: the
  files have line breaks and trailing spaces in them.
- `convert.ts`, `csv.ts`, `xlsx.ts`: whole tables for `scripts/nutrition-convert.mjs`.
  Node runs these files by type stripping, so every import in `nutrition/` has a `.ts`
  extension, and the converter's files import nothing outside the folder.
- `grams.ts`: `gramsOf` (mass direct, sizes from `units/measures.ts`; volume needs a `ml`
  weight; a count needs a weight for its unit; a weight for the exact unit wins;
  `dúzia`/`dozen` is 12 pieces; `copo` is never converted) and `BUILTIN_GRAM_WEIGHTS`,
  which takes its densities from `units/densities.ts`. Keys are the name part of the
  grocery key, and the parser keeps plurals, so both forms are listed. Each builtin key
  has a test that parses a real line.
- `match.ts`: `nutritionCandidates` (word starts, no accents; a plural query word also
  tries its singular, "ovos" → "ovo", "limões" → "limão"; start of name, then raw,
  then fewer extra words, where cru/crua/crus/cruas/raw are not extra words). `estimate.ts`: `estimateNutrition`; `match` gets the name part of
  the key.
- Test rows are hand-written in the layout of the real files. Never copy INSA or CIQUAL
  data into the repository.

## Plan dates

Dates are `YYYY-MM-DD` strings with UTC arithmetic. Valid plan dates are years 1900 to
2199 (`isPlanDate`).

## Note writes

- `setFrontmatterKeys(text, edits)` replaces only the lines of the keys it changes and
  appends new keys at the end of the block. The body is never touched. It reads the result
  back and throws `FrontmatterWriteError` when a key does not read back as given.
- Cook history: entries `{ id, date, note, photo?, by? }`, newest first. Each write also
  sets `lastMade` and the cooked count; the count goes to the alias the note already uses.
  With no entries, the three keys are removed, so add and remove gives back the original
  bytes.
- `recipe-edit/`: `applySectionEdits` locates every section again in the current file and
  answers `conflict` when a changed section differs from the snapshot, or the section is not
  eligible. Eligible means only list items, blank lines and deeper headings. Numbered and
  bulleted items mixed is not eligible: a note lost its tips that way. Frontmatter fields go
  through `setFrontmatterKeys` with `fieldEditKeyChanges`. Line endings are kept per line.
- `importer/` also has the note template (`buildRecipeNote`), `titleToFilename` and the
  group textarea helpers.

## Suggester

- A port of the plugin's `src/suggester/` without Obsidian; `suggestRecipes` takes plain
  candidates. `migrate-mode-fields` did not come over.
- Dates score as day numbers (see `docs/architecture.md`).
- Rule fields read the raw frontmatter key (`lastMade`, `favorite`, `cookedCount`), as in
  the plugin. The info tokens resolve aliases; the scores do not.
- `buildInfoFacts` sends data (`InfoFact`); the web client phrases it. `buildInfoTokens`
  stays as the English text.
- `pantry-coverage.ts` (#131): the pseudo-field `PANTRY_COVERAGE_FIELD` (`@pantry`)
  scores `CandidateMeta.pantry` as covered / counted lines (staples left out, amounts
  ignored, names matched as `applyPantry` does), as it is, never pool-normalised. A recipe
  with nothing counted scores as missing. `withoutPantryRules` and `PANTRY_MODE_IDS` are
  for the Pantry toggle.
- `gallery/gallery-search.ts` (#131): the search terms (`ing:` prefix, quoted phrases),
  `matchesSearch` (title, tags, folder, ingredients) and `rankBySearch` (title matches
  first, stable).

## Importer

- `schema-recipe.ts`: `findSchemaRecipe`, `schemaRecipeToExtracted`. Hosts are read with a
  pattern, because core has no `URL` global.
- `file-import/`: `detectFormat` (Mealie first), `groupIntoUnits` and `expandRecipes`
  (arrays, `@graph`, one zip image per folder), `mealieToExtracted`,
  `schemaOrgToExtracted`, `convertUnit`. `expandZip` takes already-unzipped entries and
  refuses `database.json` (a Mealie full backup). Core declares `TextDecoder` locally.

## Traps

- A regex over lines that keep their `\n` must match the line break explicitly. `$`
  without `/m` matches only at the end of the string, so `tags:\n` was not seen as a key.
- `.` never matches `\r`. Every parser and writer test has a CRLF fixture.
- `\b` after an accented character fails under the `u` flag. Use a lookahead.
- `lines.map(parseFn)` passes the index as the second argument. Map with an explicit arrow.
- Core tests are typechecked only by `npm run typecheck:tests`, not by the build.
