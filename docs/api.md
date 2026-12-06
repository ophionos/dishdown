# Dishdown API

A small API for other programs: a Home Assistant to-do list, a voice assistant, or an AI
assistant through MCP. It reads and changes the shopping list, the meal plan and the
pantry, and searches and reads recipes.

- REST: `https://<your-dishdown>/api/v1/...`
- MCP (Streamable HTTP): `https://<your-dishdown>/mcp`

Version 1 does not change in a way that breaks a client. A breaking change gets a new
version path.

## Tokens

Create a token on **Settings → API tokens**. The token is shown once; Dishdown keeps only
a hash of it. Revoke a token there to stop it at once.

Send the token on every request:

```
Authorization: Bearer <token>
```

- Only an API token opens `/api/v1/` and `/mcp`, in every `DISHDOWN_AUTH` mode. A
  password or a proxy login does not open them, and a calendar feed address does not
  either.
- A missing, unknown or revoked token gets `401` with `WWW-Authenticate: Bearer`.
- A token has **read only** or **read and write** access, chosen when it is created (#125).
  A read-only token gets `403` with `"code": "readOnlyToken"` on every REST write, and on
  MCP it sees only the read tools. Tokens created before this choice existed have read and
  write access.
- A change made with a token records the token's name as the user, for example "checked
  by Home Assistant".
- The token is a password: use HTTPS, and give each program its own token.

## Errors

An error is JSON with an English message:

```json
{ "message": "No item on the list has this key." }
```

| Status | When |
| --- | --- |
| 400 | The body or a parameter is not valid. |
| 409 | A plan change that the store refuses, for example a meal on the shopping list whose recipe note is missing; or a pantry line that changed since it was read. |
| 401 | No valid API token. |
| 403 | A write with a read-only token. The answer has `"code": "readOnlyToken"`. |
| 404 | The item, recipe or meal is not found, or the feature (Shopping list, Meal plan or Pantry) is turned off on `/settings`. The second case also has `"code": "featureOff"`. |

## Shopping list

### `GET /api/v1/list`

`?shop=Mercado` answers only the items to buy at that shop (#138).

```json
{
  "locale": "pt-PT",
  "revision": 12,
  "shops": ["Supermercado", "Mercado"],
  "shop": null,
  "items": [
    {
      "key": "batatas|kg",
      "name": "Batatas",
      "amount": "2 kg",
      "text": "2 kg batatas",
      "quantity": 2,
      "unit": "kg",
      "category": "Frutas e legumes",
      "checked": false,
      "checkedBy": null,
      "recipes": ["Sopa de legumes"],
      "covered": false,
      "toBuyQuantity": 1.5,
      "toBuyAmount": "1,5 kg",
      "pantryUnitWarning": false,
      "shop": "Supermercado"
    }
  ]
}
```

- One item per grocery: the same item from two recipes and a typed line is one item with
  the amounts added.
- `key` identifies the item for a check-off. Treat it as an opaque string.
- `text` is one line for a to-do list. `amount` and `text` use the household's locale.
- `checkedBy` is a user id or a token name, or null.
- `recipes` is empty for an item typed on the list.
- The pantry (`pantry.md` in the data folder) does not remove items from the answer. Every
  item is returned, with these fields:
  - `covered` is true when the pantry has the item, so it is not to buy. It is false when
    a household member chose "Buy anyway" for the item.
  - `toBuyQuantity` and `toBuyAmount` are set when the pantry has part of the item: the
    amount that is left to buy, in `unit`. `toBuyAmount` uses the household's locale, as
    `amount`. Otherwise they are `null` and `""`.
  - `pantryUnitWarning` is true when the pantry has the item in a unit that does not
    convert to `unit`, so nothing was subtracted.
- Shops (#138): `shops` lists the household's shops (from `aisles.md`), the default first;
  it is empty when the household has none. Each item's `shop` is where to buy it: the shop
  someone moved it to, else the shop of its aisle, else the default; `null` without shops.
  With `?shop=`, `shop` in the answer names the shop (matched ignoring case and accents)
  and `items` holds only its items; an unknown shop is a `400`. Without the filter,
  `shop` is `null`.

### `POST /api/v1/list/items`

Adds one item, written as a person types it on the list, in the household's language.

```json
{ "text": "2 kg batatas", "requestId": "optional-16-to-64-chars", "shop": "Mercado" }
```

`shop` is optional: the item is then bought at that shop, as a move on the list page
(it lasts while the item is on the list). Without it, the item goes to the shop of its
aisle. A shop the household does not have is a `400`, and nothing is added.

Answers `201` with the list. With a `requestId` (16 to 64 letters, digits, `-` or `_`), a
retry of the same add is applied once.

### `POST /api/v1/list/check`

Checks off or unchecks an item. It sets a state, so a repeated call is harmless.

```json
{ "key": "batatas|kg", "checked": true }
```

Answers `200` with the list, or `404` when no item has the key.

The two endpoints below add from recipes, as "Add to list" and "Add days to list" do, so
open lists update at once. They need a read and write token.

### `POST /api/v1/list/recipe`

Puts a recipe on the list.

```json
{ "recipe": "sopa-de-legumes", "scale": 2, "includeStaples": false }
```

- `recipe` is a slug, from `GET /api/v1/recipes`. An unknown slug is `404`.
- `scale` is optional (default 1): how much of the recipe to make, as a factor.
- The rows are the recipe's ingredient lines, as the recipe page offers them, without the
  staples (salt, pepper, water, "q.b." lines). With `"includeStaples": true` every line is
  added. A recipe whose lines are all staples needs `includeStaples`, else it is a `400`.
- **It replaces the recipe's earlier rows**, as the recipe page does. A second call with
  another `scale` changes the amounts and does not add the recipe twice. A call is safe to
  repeat.

Answers `200` with the list, as `GET /api/v1/list`.

### `POST /api/v1/list/plan`

Puts every planned recipe meal of a date range on the list.

```json
{ "from": "2026-11-30", "to": "2026-12-06" }
```

`from` and `to` are required (YYYY-MM-DD, both included, `to` not before `from`, at most
92 days). This needs the Meal plan as well as the Shopping list: with the Meal plan off
the answer is `404` with `"code": "featureOff"`.

Answers `200` with the list, as `GET /api/v1/list`, and `skipped`: the meals that were
left out because their recipe note is missing.

```json
{ "locale": "pt-PT", "revision": 13, "items": [], "skipped": [{ "date": "2026-12-01", "title": "Sopa de legumes" }] }
```

## Meal plan

### `GET /api/v1/plan?from=YYYY-MM-DD&to=YYYY-MM-DD`

The dated meals of a range, both days included, at most 92 days. Without `from` and `to`:
today and the next 6 days, in the server's time zone. Meals not yet given a day are not
included.

```json
{
  "locale": "pt-PT",
  "from": "2026-11-29",
  "to": "2026-12-05",
  "mealTypes": [{ "id": 1, "name": "Almoço" }],
  "meals": [
    {
      "id": 7,
      "date": "2026-11-29",
      "mealType": "Almoço",
      "title": "Sopa de legumes",
      "recipe": {
        "title": "Sopa de legumes",
        "slug": "sopa-de-legumes",
        "url": "https://food.example/recipes/sopa-de-legumes"
      },
      "leftovers": false,
      "time": { "start": "13:00", "end": "14:30" },
      "away": false,
      "servingsScale": 1,
      "onList": true
    }
  ]
}
```

- `recipe` is null for a custom meal (a label only). `recipe.url` is null when the note is
  gone.
- `time` is the day's time window for the meal type, or null. A day without its own
  window gets the meal type's default window, if it has one (#64). `away` is true when
  that window is "not at home".
- `leftovers` is true for Redom leftovers of an earlier meal.

The three endpoints below change the plan, as the Plan page does, so open pages update at
once. They follow the Meal plan toggle on `/settings` (off: `404` with `"code":
"featureOff"`) and need a read and write token. Take a meal's `id` and the meal type
names from `GET /api/v1/plan`. Meal types are matched by name, ignoring case and accents.
The plan has no undo.

### `POST /api/v1/plan/meals`

Adds a meal on a date. The API cannot put a meal in the queue of meals without a day.

```json
{
  "date": "2026-11-29",
  "mealType": "Almoço",
  "recipe": "sopa-de-legumes",
  "scale": 1,
  "redomPortions": 2,
  "requestId": "optional-16-to-64-chars"
}
```

- `date` is required. `mealType` is optional: without it the meal has no meal type; an
  unknown name is `400` and the answer lists the names.
- Give exactly one of `recipe` (a slug, from `GET /api/v1/recipes`) or `label` (a custom
  meal, 1 to 200 characters). An unknown slug is `404`.
- `scale` is optional (default 1). `redomPortions` is optional, above 0 and at most 100,
  and only with `recipe`: the meal gets a leftovers meal, as in the Plan page.
- Everything is checked before anything is written.

Answers `201` with the new meal as `GET /api/v1/plan` shows it:

```json
{ "meal": { "id": 8, "date": "2026-11-29", "mealType": "Almoço", "title": "Sopa de legumes", "...": "..." } }
```

With a `requestId`, a retry of the same add is applied once. The retry answers `200` with
`{ "meal": null }`.

### `POST /api/v1/plan/move`

```json
{ "id": 8, "date": "2026-11-30", "mealType": "Jantar" }
```

`date` is required; without `mealType` the meal has no meal type. A Redom meal takes its
leftovers along. Answers `200` with `{ "meal": { ... } }` after the move, or `404` when no
meal has the id.

### `POST /api/v1/plan/remove`

```json
{ "id": 8 }
```

Answers `200` with `{ "removed": { "id": 8, "title": "Sopa de legumes", "date": "2026-11-30" } }`,
or `404` when no meal has the id. The removal also removes the meal's leftovers and its
items on the shopping list. **It cannot be undone.**

## Pantry

`pantry.md` in the data folder lists what the household has, one line per item. A line is
`- Azeite` (the household has it) or `- *500 g* arroz` (an amount between asterisks, then
the name); a heading such as `## Congelador` starts a group. Pantry endpoints follow the
Pantry toggle on `/settings` (off: `404` with `"code": "featureOff"`). The pantry has no
undo.

### `GET /api/v1/pantry`

```json
{
  "locale": "pt-PT",
  "exists": true,
  "groups": [
    { "heading": null, "items": [{ "line": 2, "text": "- Azeite", "amount": null, "name": "Azeite" }] },
    { "heading": "Congelador", "items": [{ "line": 6, "text": "- *500 g* arroz", "amount": "500 g", "name": "arroz" }] }
  ]
}
```

- The first group has `heading: null`: the lines before the first heading. Other groups
  are the headings of level 2 and deeper; `heading` is the title without its `#` marks.
- `line` is the 0-based line number in `pantry.md`. `text` is the line as written.
  `amount` is the amount as written, or null. `name` is the rest of the item.
- `exists` is false while `pantry.md` is missing; the first add creates it.

### `POST /api/v1/pantry/items`

Adds a line at the end of a group. A read and write token is needed.

```json
{ "text": "*1 kg* ervilhas", "group": "Congelador" }
```

- `text` is 1 to 200 characters on one line, written as the note writes an item (see
  above); it is added as `- <text>`. It does not check for a duplicate.
- `group` is optional: a heading title from `GET`, matched ignoring case and accents. An
  unknown title is `400` and the message lists the titles. If two headings have the same
  title, the first one is used. Without `group` the line goes to the lines without a group.

Answers `201` with the pantry, as `GET /api/v1/pantry`. A `pantry.md` that ends inside a
code block is `400`.

### `POST /api/v1/pantry/remove`

Removes a line. A read and write token is needed.

```json
{ "line": 6, "text": "- *500 g* arroz" }
```

`line` and `text` are the values that `GET` returned. If that line is not that text any
more (someone edited the file), nothing changes and the answer is `409` with "The pantry
changed since it was read. Read it again." A line that is not a list item is `400`.

Answers `200` with the pantry.

Writes go through the same writer as the Pantry page: the line endings (LF or CRLF) and
every other line of the note stay as they are. A change makes open lists and pantry pages
load again. A change does not record a user, because `pantry.md` has no place for one.

## Recipes

Recipes are always on (no feature toggle). Both endpoints only read, so a read-only token
can call them.

### `GET /api/v1/recipes?q=&tag=&ingredient=&limit=`

Searches the recipes. Every condition must match.

- `q`: search text, as on the recipes page. Words are AND-ed and match the title, a tag, the
  folder or an ingredient, ignoring case and accents. `"grão de bico"` is a phrase.
  `ing:cenoura` or `ing:"grão de bico"` matches ingredient names only.
- `tag` (repeatable): the recipe has a tag equal to this one, ignoring case and accents.
  The whole tag must match.
- `ingredient` (repeatable): the recipe has an ingredient whose name contains this text
  (the same as `ing:"<value>"`).
- `limit`: a whole number from 1 to 100. Default 20. Anything else is `400`.

With `q`, recipes whose title has every plain word come first; the rest keep the title
order. Without `q`, the order is the title order.

```json
{
  "locale": "pt-PT",
  "total": 1,
  "recipes": [
    {
      "title": "Sopa de legumes",
      "slug": "sopa-de-legumes",
      "url": "https://food.example/recipes/sopa-de-legumes",
      "tags": ["Food", "Vegan"],
      "servings": 6,
      "totalTime": 45,
      "ingredients": ["batatas médias", "cenoura", "curgete"]
    }
  ]
}
```

- `total` is the number of matches before `limit`.
- `totalTime` is in minutes, or null. `servings` is a number, or null.

### `GET /api/v1/recipes/<slug>`

One recipe. Take the `slug` from the search, or from a meal of the plan. An unknown slug
is `404`.

```json
{
  "locale": "pt-PT",
  "title": "Sopa de legumes",
  "slug": "sopa-de-legumes",
  "url": "https://food.example/recipes/sopa-de-legumes",
  "tags": ["Food", "Vegan"],
  "servings": 6,
  "times": { "prep": null, "cook": null, "total": 45 },
  "diet": [],
  "allergens": [],
  "favorite": false,
  "intro": "",
  "ingredientGroups": [
    {
      "heading": null,
      "items": [
        { "text": "*1,5 l* de água", "quantity": 1.5, "unit": "l", "name": "água", "note": null, "recipe": null }
      ]
    }
  ],
  "method": "",
  "instructionGroups": [
    { "heading": null, "steps": ["Descasque e corte os legumes em pedaços."] }
  ],
  "notes": "## Notas

Esta receita ..."
}
```

- `intro`, `method` and `notes` are the Markdown of the note as it is, not HTML. `intro` is
  what comes before the ingredients, `method` is the prose between the ingredients and the
  steps, and `notes` is everything after the steps.
- `instructionGroups` has the steps, each one as Markdown without its list marker.
- An item has the line as written (`text`) and its parsed `quantity`, `unit`, `name` and
  `note` (null when the line has no name). The quantity is the base amount of the note.
  `recipe` is `{ "title", "slug", "url" }` when the line is a reference to another recipe
  (`[[Molho]]`) that the app finds, else null.
- The answer has no file path, cook history or ratings.

## MCP

`/mcp` speaks MCP over Streamable HTTP, protocol versions `2025-06-18` and `2025-03-26`,
with tools only. It is stateless: no session id, and every POST answers with one JSON
message (no event stream). `GET` and `DELETE` answer `405`.

| Tool | Does |
| --- | --- |
| `get_shopping_list` | `{ "shop"? }`, the list, as `GET /api/v1/list`. |
| `add_shopping_item` | `{ "text", "shop"? }`, as `POST /api/v1/list/items`. |
| `check_shopping_item` | `{ "key", "checked" }`, as `POST /api/v1/list/check`. |
| `add_recipe_to_list` | `{ "recipe", "scale"?, "includeStaples"? }`, as `POST /api/v1/list/recipe`. It replaces the recipe's earlier rows. |
| `add_planned_meals_to_list` | `{ "from", "to" }`, as `POST /api/v1/list/plan`. Needs the Meal plan too. |
| `get_meal_plan` | `{ "from"?, "to"? }`, as `GET /api/v1/plan`. |
| `add_meal` | `{ "date", "mealType"?, "recipe"? \| "label"?, "scale"?, "redomPortions"?, "requestId"? }`, as `POST /api/v1/plan/meals`. `recipe` is a slug from `search_recipes`. |
| `move_meal` | `{ "id", "date", "mealType"? }`, as `POST /api/v1/plan/move`. |
| `remove_meal` | `{ "id" }`, as `POST /api/v1/plan/remove`. Marked destructive: it cannot be undone. |
| `get_pantry` | `{}`, as `GET /api/v1/pantry`. |
| `add_pantry_item` | `{ "text", "group"? }`, as `POST /api/v1/pantry/items`. `text` can carry an amount: `*500 g* arroz`. |
| `remove_pantry_item` | `{ "line", "text" }` from `get_pantry`, as `POST /api/v1/pantry/remove`. Marked destructive: it cannot be undone. |
| `search_recipes` | `{ "query"?, "tags"?, "ingredients"?, "limit"? }`, as `GET /api/v1/recipes`. |
| `get_recipe` | `{ "slug" }`, as `GET /api/v1/recipes/<slug>`. |

Each result has the JSON answer as `structuredContent` and as text. A refused call is a
result with `isError: true` and the message.

The list tools need the Shopping list, the meal plan tools need the Meal plan, and the
pantry tools need the Pantry, on `/settings`, "Features". `add_planned_meals_to_list` needs
the Shopping list and the Meal plan. The recipe tools have no toggle. A tool of a feature
that is off is not listed, and a call of it is answered as an unknown tool.

A read-only token sees only the tools that read. A call of a tool that writes is a
result with `isError: true` and a message that the token can only read.

A client configuration, for a client that supports remote servers with a header:

```json
{
  "mcpServers": {
    "dishdown": {
      "type": "http",
      "url": "https://food.example/mcp",
      "headers": { "Authorization": "Bearer <token>" }
    }
  }
}
```

## Home Assistant

Dishdown ships no Home Assistant integration. The REST API fits the
[RESTful](https://www.home-assistant.io/integrations/rest/) sensor and
[RESTful Command](https://www.home-assistant.io/integrations/rest_command/) integrations.
For example, a command that adds an item:

```yaml
rest_command:
  dishdown_add:
    url: "https://food.example/api/v1/list/items"
    method: POST
    headers:
      Authorization: !secret dishdown_token
    content_type: "application/json"
    payload: '{"text": "{{ text }}"}'
```

Put `Bearer <token>` in `secrets.yaml` as `dishdown_token`.
