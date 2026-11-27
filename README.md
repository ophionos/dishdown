# Dishdown: Redom Kitchen

A self-hosted web app for Markdown recipes, dated meal plans and a pt-PT shopping list.
The recipes are plain Markdown files on disk.

## Status

These parts work (`DESIGN.md` §11 steps 3 to 6e):

- a recipe gallery with search, tag and folder filters, and sorting;
- a recipe page with ingredient groups, steps, notes, a servings scaler (`?scale=2`) and
  ingredient checkboxes;
- timers started from duration phrases in the steps ("cozer 10 minutos", "bake for
  25-30 minutes"). Several can run at once. They survive navigation and a reload;
- cook mode, which keeps the screen awake (Screen Wake Lock API, needs HTTPS or
  localhost) and enlarges the text.

- a shopping list (`/list`): add a recipe from its page at the current scale, or type an
  item ("2 kg batatas"). The same ingredient from several recipes becomes one line. Items
  are grouped by supermarket aisle (in Portuguese for `pt-PT`) or by recipe. Check-offs
  appear on other open devices at once (Server-Sent Events). "Copy" puts the list on the
  clipboard as text.

- offline use: a service worker saves the app, every recipe page, the shopping list and
  the meal plan of the current week.
  Images are saved after they are viewed once. With no connection, saved pages open and
  check-offs still work. They are saved on the device and sent when the connection
  returns. Adding or removing items needs a connection. A service worker runs only over
  HTTPS or on `localhost`, so serve it with `tailscale serve` or another HTTPS proxy.
  The web manifest has only an SVG icon: Chrome can install the app, but iOS needs a PNG
  icon, which is not there yet.

- cook history on each recipe page: "Mark as cooked" with a date, a note and a photo.
  The browser shrinks the photo to a JPEG under 512 KB before upload. The history is
  stored in the note's frontmatter, so it stays with the recipe. A photo file is deleted
  when its entry is deleted or its photo is replaced. The plugin's `## Cook History` body
  section is hidden on the page when the frontmatter has a history.

- a meal plan (`/plan`), one week at a time. Each day has the configured meal types
  (Almoço and Jantar for `pt-PT`), each with an optional time window (`13h30~15h`) or
  "not at home". A recipe that takes longer than its window gets a warning. A "Redom"
  meal makes extra portions: the next day gets a leftovers entry, or the unscheduled
  queue when nobody is at home then. "Add to list" puts the planned recipes of a date
  range on the shopping list, with the extra portions included.
  "Suggest" in a meal's add form ranks recipes with a suggester mode ("Find new
  recipes", "Rediscover favorite recipes", "My Go-to recipes"), from the cook history and
  the `favorite` field. Recipes longer than that meal's time window are left out.
  `/settings` edits the modes: add one, change its filters and scoring rules, reorder,
  delete, or pick the default. A built-in mode can be reset but not deleted.

- recipe editing: "Edit" on a recipe page opens a form with the times, servings,
  ingredients, steps, notes, image and nutrition. A section is a list with one item per
  line and `## Name` lines for groups. Only the changed parts of the note are rewritten,
  so the rest of the file keeps its bytes and line endings. RecipeMD notes are edited
  the same way. "Edit as Markdown" (CodeMirror) edits the whole note. A save is refused
  when the file changed since the page opened (in Obsidian or a sync tool, for example).
  An optional rename changes the file name and keeps the recipe on the plan and the
  list. Links in other notes are not changed. "New recipe" on the gallery creates a note
  in a folder, in RecipeMD format by default. Editing needs a connection.
- recipe import: the New recipe form reads a recipe from a web address (pages with
  schema.org Recipe data, which most recipe sites have, and YouTube or TikTok
  descriptions) or from pasted text, with the Portuguese section words. A page without
  recipe data is read as text, with a warning to check every field. The form shows
  the result to check before the note is created. The image is saved into `images/`.
  Import reads only public addresses (no local network), with limits of 5 MB and 15 s.

- file import: `/import` (linked from New recipe) reads schema.org JSON files and Mealie
  recipe exports (`.json`, or a `.zip` with its image) in the browser. It shows how many
  recipes it found, then creates them one by one in a folder you choose. A taken name is
  skipped, or kept with a number ("Name (2)"). One recipe can open in the New recipe form
  to check first. A Mealie full backup is refused.
- share links: "Share" on a recipe page makes a public, read-only address
  (`/s/<random token>`) for that one recipe. A link expires after 1 day, 7 days or 30
  days, or never, and can be revoked on the recipe page or on `/settings`. The shared
  page has the recipe with scaling and timers. It has no cook history, no way into the
  rest of the app, and it serves only that recipe's images. Anyone who has the address
  can read the recipe, so treat it like a password.

- sign-in (optional): a shared password (`basic`), or the user from a reverse proxy
  such as `tailscale serve` (`header`). See "Authentication" below.

`DESIGN.md` is the specification and holds the plan of work.

## Layout

- `packages/core`: the domain logic. Pure TypeScript, no framework. One runtime
  dependency (`yaml`).
- `apps/web`: the SvelteKit 3 app (`adapter-node`). It serves the UI and the API from one
  Node process.
- `examples/en` and `examples/pt-PT`: a few synthetic recipes in English and in European
  Portuguese, each a complete data folder. The server specs use `examples/pt-PT`.

## Recipes on disk

```
$DISHDOWN_DATA_DIR/
  recipes/**/*.md   one recipe per file; subfolders are allowed
  images/           images referenced from the notes (they can also sit next to a note)
  dishdown.db       SQLite: the shopping list (created at startup)
```

Back up the whole folder, with the server stopped. While it runs, SQLite keeps recent
writes in `dishdown.db-wal`, so a plain file copy can miss them or catch a half-written
page. For a backup without a stop, use `sqlite3 dishdown.db ".backup backup.db"`.
Dishdown writes to `recipes/` only to change a recipe's cook history, and then only the
frontmatter: the `cookHistory` list, `lastMade` and the cooked count. Every other line stays
as it was. A write goes to a temp file first and then replaces the note. Cook photos go
to `images/cooked/`.

Both formats work: RecipeMD (`---` dividers) and heading-based notes (`## Ingredients` /
`## Instructions`). The server watches the folder, so new or changed files show up after a
page reload. If the `recipes/` folder did not exist when the server started, restart the
server once after you create it.

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `DISHDOWN_DATA_DIR` | `./data` (from the working directory) | Folder that holds `recipes/`, `images/` and `dishdown.db` |
| `DISHDOWN_LOCALE` | `en` | Recipe language for parsing and number format: `en` or `pt-PT`. Another value stops the server at startup |
| `DISHDOWN_LANGUAGE` | `en` | Default UI language: `en` or `pt-PT`. Each device can pick another on `/settings`. Another value stops the server at startup |
| `PORT` / `HOST` | `3000` / `0.0.0.0` | Listen address (`adapter-node`) |
| `BODY_SIZE_LIMIT` | `512K` | Largest request body (`adapter-node`). Cook photos are resized to fit the default; the server refuses a photo above 512 KB in any case |
| `DISHDOWN_AUTH` | `none` | `none`, `basic` or `header` (see "Authentication"). Another value stops the server at startup |
| `DISHDOWN_BASIC_PASSWORD_HASH` | | `basic`: the hash from `npm run hash-password` |
| `DISHDOWN_BASIC_PASSWORD_HASH_FILE` | | `basic`: a file that holds the hash (Docker secrets). Set this or the variable above, not both |
| `DISHDOWN_TRUSTED_PROXIES` | | `header`: required. The proxy addresses or CIDRs, comma-separated |
| `DISHDOWN_AUTH_HEADER` | `Tailscale-User-Login` | `header`: the header that holds the user |

## Authentication

Share links (`/s/...`) and `/health` never ask for a login. Everything else follows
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

When the signed-in user on a device changes, Dishdown deletes the earlier user's offline
pages and unsent check-offs on that device. There is no sign-out button: sign out at the
proxy, or close the browser in `basic` mode.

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

## Running the build

`apps/web/build` has no runtime dependencies. It runs with plain Node:

```sh
DISHDOWN_DATA_DIR=/srv/dishdown/data DISHDOWN_LOCALE=pt-PT PORT=3000 node apps/web/build
```

`GET /health` answers with JSON (`status`, versions and the recipe count).

## Docker

The image `ghcr.io/ophionos/dishdown` is built for `linux/amd64` and `linux/arm64`
(a Raspberry Pi 4 or 5 with a 64-bit OS). Tags:

- `latest` and `<version>` (for example `0.1.0`): releases.
- `main` and `sha-<commit>`: the newest build of the `main` branch.

`compose.yaml` in this repository is a starting point:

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

## Licence

Dishdown is licensed under the GNU Affero General Public License v3.0 only
(`AGPL-3.0-only`). See `LICENSE`. Code adapted from other projects keeps its notice in
`THIRD_PARTY_NOTICES`.
