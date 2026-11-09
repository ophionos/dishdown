# Dishdown: Redom Kitchen

A self-hosted web app for Markdown recipes, dated meal plans and a pt-PT shopping list.
The recipes are plain Markdown files on disk.

## Status

Repository scaffold only. Nothing works yet beyond a placeholder page and a health
check. `DESIGN.md` is the specification and holds the plan of work.

## Layout

- `packages/core`: the domain logic. Pure TypeScript, no framework, no runtime
  dependencies.
- `apps/web`: the SvelteKit 3 app (`adapter-node`). It serves the UI and the API from one
  Node process.

## Development

Node 26 is required (see `.nvmrc`). `.npmrc` sets `engine-strict=true`, so another
version fails `npm install`.

```sh
npm install
npm run dev              # dev server for apps/web
npm run typecheck        # source: tsc for core, svelte-check for web
npm run typecheck:tests  # tests/ folders, checked separately
npm test                 # vitest in every workspace
npm run build            # production build into apps/web/build
PORT=3000 npm start      # run the build; GET /health answers with JSON
```

## Licence

Dishdown is licensed under the GNU Affero General Public License v3.0 only
(`AGPL-3.0-only`). See `LICENSE`. Code adapted from other projects keeps its notice in
`THIRD_PARTY_NOTICES`.
