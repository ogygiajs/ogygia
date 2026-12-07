# ogygia

SSR regions for SvelteKit, with no patches to Kit or Svelte. A pnpm monorepo: packages live in
`packages/*`, apps in `apps/*`.

- Check one package: `pnpm build:lib` (tests import the built packages), then
  `pnpm --filter <pkg> check` (types and tests).
- Lint and format: `pnpm lint`, `pnpm format`.

## How work lands

- `main` is development (PRs target it). `latest` is what npm has, moved only by the release
  workflow. `lts-0.12` is the 0.12.x patch line.

## Owner rules no check holds yet

- A new public API (an export, an option key, a package.json field, a message code) needs the
  owner's yes before it is built (#2608).
- No customer, vendor or employer names in code, commits, PRs or issues (#2603).
- Never force push; a stacked PR merges its parent in, never rebases (#2607).
- Names: public ones (exports, option keys) camelCase, classes and components PascalCase,
  internal ones snake_case; a public name says region, never island (#2598).
