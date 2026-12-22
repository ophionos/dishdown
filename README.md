# Dishdown: Redom Kitchen

A self-hosted recipe app where **your recipes stay plain Markdown files**. Dishdown reads
a folder of notes (an Obsidian vault works), and adds a phone-friendly recipe view, a dated
meal plan, a merged shopping list that works offline, and import from recipe sites.

> **Status:** early, and in daily use by one household. See the
> [releases](https://github.com/ophionos/dishdown/releases); the `main` image is the
> newest build. Expect changes.

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/gallery.png" alt="The recipe gallery with search, tag filters and five recipe cards with photos"></td>
    <td width="50%"><img src="docs/screenshots/gallery-list.png" alt="The recipe gallery as a list, with favourite, time, servings, rating and tags for each recipe"></td>
  </tr>
  <tr>
    <td colspan="2" align="center"><img src="docs/screenshots/plan.png" width="70%" alt="The meal plan for one week, with lunch time windows and a Redom dinner"></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/screenshots/recipe.png" width="300" alt="A recipe page on a phone, with times, rating, nutrition and cook count"></td>
    <td align="center"><img src="docs/screenshots/list.png" width="300" alt="The shopping list on a phone, grouped by aisle, with checked items"></td>
  </tr>
</table>

*Screenshots in the dark theme, from the English example recipes in [`examples/en`](examples/en)
with a week of plan entries. The photos are CC0 from Wikimedia Commons:
[curry](https://commons.wikimedia.org/wiki/File:Chicken_curry_Trivandrum.jpg),
[lentil soup](https://commons.wikimedia.org/wiki/File:Homemade_Lentil_Soup_-_Lavash_2025-02-10.jpg),
[lemon cake](https://commons.wikimedia.org/wiki/File:Lemon_Cake_-_Olea_2025-08-17.jpg),
[pasta salad](https://commons.wikimedia.org/wiki/File:Picnic_Pasta_Salad.jpg),
[rice](https://commons.wikimedia.org/wiki/File:Bowl_of_white_rice_02.jpg).*

**Dishdown** is dish + Markdown. **Redom Kitchen** is a Portuguese play on words:
*(Re)stos de (On)tem*, "yesterday's leftovers", said quickly, sounds like "Redom".

## Why another recipe app

- **Your files are the database.** Recipes are Markdown notes with YAML frontmatter, in
  folders you choose. Edit them in Dishdown, in Obsidian, or in any text editor. Dishdown
  rewrites only the lines it changes, so the rest of a note keeps its bytes.
- **Meal plans with real dates.** Each meal can have a time window (`13h30~15h`) or "not at
  home". Dishdown warns when a recipe does not fit, and the suggester leaves out recipes
  that take too long.
- **Leftovers on purpose.** Mark a dinner as "Redom" to cook extra: the next day's lunch
  becomes the leftovers, and the shopping list buys for both. A meal without a recipe can
  make leftovers too.
- **A shopping list in your recipes' language.** A rule-based parser with per-language
  vocabularies reads the ingredient lines, merges the same ingredient from several recipes,
  and groups the list by supermarket aisle. It speaks English and European Portuguese
  today; a new language is a set of locale files, not a new parser. Many recipe apps parse
  English only.
- **Small and offline-first.** One Node process with SQLite, about 80 MiB of memory. The
  recipes, the list and this week's plan stay available with no connection, and check-offs
  and typed items sync when it returns.

Mealie and Tandoor are good apps with their own databases. Dishdown is for people who want
the Markdown files to stay the source of truth.

## Features

- **Recipes:** gallery with search and filters, servings scaler, step timers from phrases
  like "bake for 25-30 minutes", cook mode that keeps the screen on and shows one step at
  a time, a print view, cook history with photos, amounts in metric or US units, and a
  search by ingredient.
- **Editing:** a structured form or a Markdown editor, tags with suggestions, new recipes,
  renames that keep the plan and list intact and can update links in other notes, and a
  trash to restore deleted recipes from.
- **Nutrition estimates:** energy and macros per serving from the ingredients, with foods
  you confirm from USDA SR Legacy (included) or tables you convert (INSA, CIQUAL).
- **Import:** from a web address (schema.org data and rules for Portuguese sites), pasted
  text, schema.org JSON files and Mealie exports. Optional AI import reads a photo or text
  with an OpenAI-compatible model, such as a local LM Studio or Ollama. US measures become
  metric at import.
- **Planning:** a weekly view of dated meals, time windows (a default per meal type, a copy
  to other days or the whole week, a 12h or 24h clock), leftovers, a suggester with
  editable modes ("Find new recipes", "Rediscover favorites"), and a calendar feed
  (`.ics`) for your phone.
- **Shopping list:** merged and grouped by aisle, recipe names that link to their recipes,
  recipe references expanded into their ingredients, a `pantry.md` that covers what you
  already have, your own aisle order and shops, suggestions from earlier items, live
  check-offs across devices, offline check-offs and offline adds.
- **Sharing:** read-only links to a recipe, the list or the plan, with an expiry and revoke.
- **API and MCP:** token access to the recipes, list, plan and pantry for other programs
  ([`docs/api.md`](docs/api.md)), and the same operations as MCP tools for an AI assistant.
- **Interface:** English and European Portuguese; System, Light, Dark, AMOLED and eInk
  themes; installable on iOS and Android.
- **Sign-in (optional):** a shared password, or the user from a reverse proxy such as
  `tailscale serve`, with an optional read-only sign-in.
- **Settings:** turn whole features (such as the plan or the pantry) off for the household.

[`docs/features.md`](docs/features.md) describes each part in detail.

## A recipe note

Dishdown reads [RecipeMD](https://recipemd.org/) notes (`---` dividers) and notes with
`## Ingredients` / `## Instructions` headings:

```markdown
---
tags:
  - Food
  - Meat
servings: "4"
prepTime: 15
cookTime: 35
---
# Weeknight Chicken Curry

A mild curry from the store cupboard. Serve it with [[Sides/Fluffy Basmati Rice]].

---

- *2 tbsp* sunflower oil
- *1* onion (finely chopped)
- *600 g* chicken thighs
- Salt to taste

---

1. Fry the onion for 8 minutes, until soft and golden.
2. Add the chicken and simmer for 20-25 minutes.
```

More examples are in [`examples/en`](examples/en) and [`examples/pt-PT`](examples/pt-PT).

## Try it

### With Docker

The image `ghcr.io/ophionos/dishdown` runs on `linux/amd64` and `linux/arm64` (a
Raspberry Pi 4 or 5 with a 64-bit OS).

```sh
mkdir -p data/recipes data/images
cp your-recipes/*.md data/recipes/      # or start empty and use "New recipe"
sudo chown -R 1000:1000 data            # the image runs as uid 1000
docker run -d --name dishdown -p 127.0.0.1:3000:3000 -v "$PWD/data:/data" \
  -e TZ=Europe/Lisbon ghcr.io/ophionos/dishdown:latest
```

Then open <http://localhost:3000>. For a lasting setup, use [`compose.yaml`](compose.yaml)
and see "Docker" below.

### From source

Node 26 is required.

```sh
git clone https://github.com/ophionos/dishdown.git
cd dishdown
npm install
npm run dev        # English example recipes
npm run dev:pt     # Portuguese example recipes, pt-PT parsing
```

## Recipes on disk

```
$DISHDOWN_DATA_DIR/
  recipes/**/*.md   one recipe per file; subfolders are allowed
  images/           images referenced from the notes (they can also sit next to a note)
  dishdown.db       SQLite: the meal plan, the shopping list, settings, share links and
                    access tokens
  pantry.md         optional: what the household has, one item per line
  nutrition/        optional: nutrition tables you converted (INSA, CIQUAL) and
                    mapping.json, the foods and weights you chose for estimates
```

Dishdown writes to `recipes/` when you edit, create, rename or import a recipe, and when
you add cook history (the `cookHistory` list, `lastMade` and the cooked count in the
frontmatter). An edit rewrites only the lines it changes. A write goes to a temp file first
and then replaces the note. Cook photos go to `images/cooked/`, imported images to
`images/imported/`. "Add to pantry" and "Remove from pantry" on the list, and the Pantry page,
change lines of `pantry.md`.

The server watches the folder, so new or changed files show up after a page reload. If the
`recipes/` folder did not exist when the server started, restart the server once after you
create it.

**Backups.** Back up the whole folder, with the server stopped. While it runs, SQLite keeps
recent writes in `dishdown.db-wal`, so a plain file copy can miss them or catch a
half-written page. For a backup without a stop, use
`sqlite3 dishdown.db ".backup backup.db"`.

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `DISHDOWN_DATA_DIR` | `./data` (from the working directory) | Folder that holds `recipes/`, `images/` and `dishdown.db` |
| `DISHDOWN_LOCALE` | `en` | Recipe language for parsing and number format: `en` or `pt-PT`. Another value stops the server at startup |
| `DISHDOWN_LANGUAGE` | `en` | Default UI language: `en` or `pt-PT`. Each device can pick another on `/settings`. Another value stops the server at startup |
| `TZ` | the system's | Time zone for "today" on the meal plan |
| `PORT` / `HOST` | `3000` / `0.0.0.0` | Listen address (`adapter-node`) |
| `BODY_SIZE_LIMIT` | `512K` | Largest request body (`adapter-node`). Cook photos are resized to fit the default; the server refuses a photo above 512 KB in any case |
| `DISHDOWN_AUTH` | `none` | `none`, `basic` or `header` (see "Authentication"). Another value stops the server at startup |
| `DISHDOWN_BASIC_PASSWORD_HASH` | | `basic`: the hash from `npm run hash-password` |
| `DISHDOWN_BASIC_PASSWORD_HASH_FILE` | | `basic`: a file that holds the hash (Docker secrets). Set this or the variable above, not both |
| `DISHDOWN_TRUSTED_PROXIES` | | `header`: required. The proxy addresses or CIDRs, comma-separated |
| `DISHDOWN_AUTH_HEADER` | `Tailscale-User-Login` | `header`: the header that holds the user |
| `DISHDOWN_BASIC_READ_ONLY_PASSWORD_HASH` | | `basic`: optional. The hash of a second password that signs in as read-only |
| `DISHDOWN_BASIC_READ_ONLY_PASSWORD_HASH_FILE` | | `basic`: a file that holds the read-only hash. Set this or the variable above, not both |
| `DISHDOWN_READ_ONLY_USERS` | | `header`: optional. The proxy users that are read-only, comma-separated, any case |
| `DISHDOWN_AI_URL` | | AI import (off when unset): the base URL of an OpenAI-compatible API, ending in `/v1`, for example `http://192.168.1.20:1234/v1` (LM Studio) or `http://192.168.1.20:11434/v1` (Ollama). From a container, `localhost` is the container itself: use the machine's LAN address, and let the model server listen on the network. The provider receives the photo or the text. A value that is not http or https stops the server at startup |
| `DISHDOWN_AI_MODEL` | | AI import: the model name, for example a vision model. Required when `DISHDOWN_AI_URL` is set |
| `DISHDOWN_AI_KEY` | | AI import: an API key, sent as `Authorization: Bearer`. Optional (local servers need none). Never sent to the browser or written to the log |

## Authentication

Share links (`/s/...`) and `/health` never ask for a login. The calendar feed
(`/feed/<token>.ics`) and the API (`/api/v1/...`, `/mcp`) need a token that you make
and revoke on `/settings`, in every mode, and no login. Everything else follows
`DISHDOWN_AUTH`.

**`none`** (the default): no login. Use it only where the network itself keeps strangers
out, for example on a Tailscale network.

**`basic`**: one shared password for the household, with any user name. Make the hash
and give it to the server:

```sh
npm run hash-password            # asks for the password twice, without echo
DISHDOWN_AUTH=basic DISHDOWN_BASIC_PASSWORD_HASH='scrypt$15$8$1$...' node apps/web/build
```

Quote the hash with single quotes: it contains `$`. Basic auth sends the password with
every request, so use it **only over HTTPS** (`tailscale serve` gives you HTTPS). A
wrong password is answered after one second. Actions in this mode are not linked to a
person.

**`header`**: a reverse proxy signs people in and passes the user in a header, for
example `tailscale serve` (`Tailscale-User-Login`), Authelia or Authentik (often
`Remote-User`). Dishdown records that user on check-offs and cook history.

> **Warning.** Any client can send a header. Dishdown accepts the user header only from
> the addresses in `DISHDOWN_TRUSTED_PROXIES`, and refuses every request from any other
> address, with or without the header. Make sure that the proxy is the only way to
> reach Dishdown, and that the proxy removes the header from incoming requests and sets
> it itself. If the proxy is misconfigured, anyone who can reach it can act as any user.

Dishdown checks the address of the connection itself. It never reads
`X-Forwarded-For`, and adapter-node's `ADDRESS_HEADER` does not change the check.
With `tailscale serve` on the same host, use `DISHDOWN_TRUSTED_PROXIES=127.0.0.1,::1`.
In Docker, use the address that the proxy connects from (for example the bridge
network, `172.17.0.1`).

**Read-only sign-in.** A read-only person sees the recipes, the plan and the list, and
can check items off the list. The server refuses every other change, and the pages hide
those controls. A read-only person cannot see, make or revoke share links and tokens.

- `basic`: set `DISHDOWN_BASIC_READ_ONLY_PASSWORD_HASH` (a second hash from `npm run
  hash-password`). That password signs in as read-only; the first one as before.
- `header`: list the user names in `DISHDOWN_READ_ONLY_USERS`, for example
  `DISHDOWN_READ_ONLY_USERS=guest@example.com`. Everyone else has full access.

Each setting works only in its own mode; set in another mode, it stops the server at
startup. API tokens keep their own "Read only" or "Read and write" choice.

When the signed-in user on a device changes, Dishdown deletes the earlier user's offline
pages and unsent check-offs and items on that device. A change between the full and the
read-only password counts as a change of user. There is no sign-out button: sign out at the
proxy, or close the browser in `basic` mode.

## Docker

Tags of `ghcr.io/ophionos/dishdown`:

- `latest` and `<version>` (for example `0.2.0`): releases.
- `main` and `sha-<commit>`: the newest build of the `main` branch.

[`compose.yaml`](compose.yaml) in this repository is a starting point:

```sh
mkdir -p data/recipes data/images
sudo chown -R 1000:1000 data       # the image runs as the user node (uid 1000)
docker compose up -d
tailscale serve --bg 3000          # HTTPS on your Tailscale network
```

- The container listens on `127.0.0.1:3000` of the host only. The service worker
  (offline use) and cook mode need HTTPS: use `tailscale serve` or another HTTPS proxy.
- Set `TZ` (for example `Europe/Lisbon`). "Today" on the meal plan follows it.
- Memory: about 80 MiB at idle and 100 to 130 MiB in use with 70 recipes.
  `compose.yaml` sets `mem_limit: 256m` and `--max-old-space-size=160`.
- A password hash for `basic` auth, without Node on the host:
  `docker run --rm -it ghcr.io/ophionos/dishdown node hash-password.mjs`.
- Back up `./data` as described in "Recipes on disk": with the container stopped, or
  with `sqlite3 .backup` for `dishdown.db`.
- With `header` auth, the container sees the address that the proxy connects from, not
  the proxy's own address. With a published port, that is the Docker bridge gateway, and
  every process on the host can connect from it. Read the warning in "Authentication"
  before you use `header` mode in Docker.

Build the image yourself with `docker build -t dishdown .` from the repository root.

## Development

Node 26 is required (see `.nvmrc`). `.npmrc` sets `engine-strict=true`, so another
version fails `npm install`.

```sh
npm install
npm run dev              # dev server with the English examples (examples/en), locale en
npm run dev:pt           # the Portuguese examples (examples/pt-PT), DISHDOWN_LOCALE=pt-PT
npm run dev -- --port 5174   # extra arguments go to vite
npm run typecheck        # source: tsc for core, svelte-check and the service worker for web
npm run typecheck:tests  # tests/ folders, checked separately
npm test                 # vitest in every workspace
npm run baselines        # parser baselines over fixtures/corpus/ (skips without it)
npm run build            # production build into apps/web/build
```

`npm run dev` sets `DISHDOWN_DATA_DIR` to the example folder of the locale unless you set
it yourself. The dev server writes to that folder (the database, and notes when you edit
or mark a recipe as cooked). To keep the examples clean, point `DISHDOWN_DATA_DIR` at a
copy, and use `git restore examples/` after a test.

`apps/web/build` has no runtime dependencies. It runs with plain Node:

```sh
DISHDOWN_DATA_DIR=/srv/dishdown/data DISHDOWN_LOCALE=pt-PT PORT=3000 node apps/web/build
```

`GET /health` answers with JSON (`status`, versions and the recipe count).

**Layout:**

- `packages/core`: the domain logic. Pure TypeScript, no framework. One runtime
  dependency (`yaml`).
- `apps/web`: the SvelteKit 3 app (`adapter-node`). It serves the UI and the API from one
  Node process.
- `examples/en` and `examples/pt-PT`: a few synthetic recipes in English and in European
  Portuguese, each a complete data folder. The server specs use `examples/pt-PT`.

[`docs/architecture.md`](docs/architecture.md) holds the rules the code keeps and the
reasons for them. Planned work is tracked in
[GitHub issues](https://github.com/ophionos/dishdown/issues).

## Origin and licence

Dishdown started as a standalone port of a personal fork of the Obsidian plugin
[Recipe Box](https://github.com/AdamArcane/obsidian-recipebox), without Obsidian. The
parser, editor, suggester and importers come from that fork.

Dishdown is licensed under the GNU Affero General Public License v3.0 only
(`AGPL-3.0-only`). See [`LICENSE`](LICENSE). Code adapted from other projects keeps its
notice in [`THIRD_PARTY_NOTICES`](THIRD_PARTY_NOTICES).
