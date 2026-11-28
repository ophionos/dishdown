# Deploy to the Raspberry Pi (handoff)

This is the handoff for the session that deploys Dishdown to the household's Raspberry Pi.
`docs/architecture.md` "Deployment" holds the rules; the README section "Docker" holds the
general instructions. This file holds only what the Pi deploy needs.

## Decided

- Image: `ghcr.io/ophionos/dishdown` (public, no login). Use a release tag
  (`:0.1.0`, `:latest`), not `:main`.
- Auth: `none`. The Tailscale network keeps strangers out.
- HTTPS: `tailscale serve` on the Pi itself, to `127.0.0.1:3000`.
- `TZ=Europe/Lisbon`, `DISHDOWN_LOCALE=pt-PT`, `DISHDOWN_LANGUAGE=pt-PT`.
- Recipes: one copy over SSH into `data/recipes/`. After that, Dishdown is where recipes
  are edited.

## Before you start

- The image has only `linux/amd64` and `linux/arm64`. Check that the Pi runs a 64-bit OS:
  `uname -m` must print `aarch64`. A 32-bit OS (`armv7l`) cannot run the image.
- Docker Engine with the Compose plugin (`docker compose version`), and Tailscale signed
  in (`tailscale status`).
- The `Image` workflow on GitHub must have a green run on `main`. For a release, run it
  by hand from `main` with the version in `package.json` (for example `0.1.0`). That run
  also creates the tag and the GitHub release.
- Never read or write `<live-vault>` from a Claude session. The user decides
  which folder to copy and runs or approves the copy.

## Steps

1. On the Pi, make a folder (for example `~/dishdown`) and put `compose.yaml` from this
   repository in it. Change `image:` to the tag you deploy.
2. `mkdir -p data/recipes data/images`.
3. Copy the recipes from the user's machine, for example
   `scp -r "<recipes folder>/." pi@<host>:~/dishdown/data/recipes/`, or `rsync -a`.
   Copy the images the notes refer to into `data/images/` (or next to the notes).
4. `sudo chown -R 1000:1000 data`. The image runs as uid 1000; a root-owned folder makes
   every write fail (cook history, edits, the database).
5. `docker compose up -d`, then `docker compose logs -f`. Expect
   `Indexed <n> recipes ... (locale pt-PT)` and `Listening on http://0.0.0.0:3000`.
6. `tailscale serve --bg 3000`, then open the `https://<pi>.<tailnet>.ts.net` address on
   a phone.

## Checks to report

| Check | How | Expected |
| --- | --- | --- |
| Health | `curl -s 127.0.0.1:3000/health`, `docker ps` | `"status":"ok"`, the right recipe count, container `healthy` |
| SQLite on arm64 | `docker compose logs` | no `ExperimentalWarning` (CI checks this too) |
| Memory at idle | `docker stats --no-stream dishdown`, 1 min after start | target under 100 MiB (`docs/architecture.md` "Constraints") |
| Memory after the offline pass | open the app on a phone over HTTPS, wait 1 min, `docker stats` | record the value |
| Memory after an import | import one recipe from a URL, then `docker stats` | record the value; under 256 MiB |
| File watcher | on the Pi, change a note in `data/recipes/` | the change shows after a page reload |
| Time zone | `/plan` | "today" is the Lisbon date (check near midnight UTC if you can) |
| Offline | install the app or load it, turn on airplane mode | recipes, list and plan open; a check-off is sent when back online |
| Images | a recipe with an image | the image shows |
| Restart | `docker compose restart` | exits in seconds (not 10 s), data intact |

Record the memory numbers as a comment on issue #5. Before the image, on Windows
x64 with the 71 corpus recipes, the server used 81 MiB after startup and 118 MiB (peak
132 MiB) after 740 page requests.

## Known limits

- The service worker needs HTTPS: the plain `http://<pi>:3000` address works without
  offline use, and the container only listens on `127.0.0.1` anyway.
- Back up `data/` with the container stopped, or use `sqlite3 data/dishdown.db
  ".backup backup.db"` (SQLite runs in WAL mode).
- If notes are later edited outside Dishdown on the Pi (for example by a sync tool), the
  watcher needs a local disk. It does not see changes that arrive over SMB or NFS.
