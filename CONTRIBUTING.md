# Contributing to ogygia

## Verifying a change

```bash
pnpm build:lib                   # tests and apps import the built packages
pnpm --filter <pkg> check        # one package: types and tests
pnpm format && pnpm lint         # formatting, lint and the repo checks
pnpm lint:test                   # the tests of the lint rules and repo checks
```

CI runs the rest (every suite, three browsers, size): the `plan` and `check` jobs in
`.github/workflows/e2e.yml` list its gates.

## Changesets

A change users can see gets a changeset that names its package: run `pnpm changeset`, pick the
package, and write one plain sentence for users. `pnpm lint` fails when a change to what a package
ships has none.
