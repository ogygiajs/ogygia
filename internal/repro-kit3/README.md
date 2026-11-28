# internal/repro-kit3

A real SvelteKit 3 app on the packed `ogygia`, the way an app installs it from npm. It has a lake in
a `csr = false` layout (regions and a hole inside), serving one `csr = false` page and one
`csr = true` page. It also has a region with a remote form and the query it refreshes, a region whose
query argument is a custom transport type, a region that reads `page`, and a region that reads a
static and a dynamic public env var from `$app/env/public` (declared in `src/env.js`). The lake is the
`(lake)` group's layout. Outside it, `/env` holds one region that wakes on interaction and reads the
dynamic var, and `/plain` holds one region that reads no env and links to `/env` and `/fixed` (router
steps). `/fixed` is prerendered with `csr = false` and holds a region that reads the dynamic var as
its module runs; `/click` is prerendered too, and its one region reads the var only when it is clicked;
`/fixed-kit` is Kit's own prerendered `csr = true` page that reads it. The spec builds the app again
with the files of `variant/` over `src/` (a transport and client hooks that read the var) and with
`paths.base` and `paths.assets` set (`REPRO_PATHS`), with a plugin whose browser half loads a module
that reads the var (`plugin/`, `REPRO_PLUGIN`), and with the files of `variant-no-env/` over `src/` (no
client code reads a public variable).

Internal. Never published. Its one user is `apps/palaestra/e2e/kit3.spec.ts`, which builds the
libraries, packs `ogygia`, copies this app to a temp folder outside the repo, installs it there, and
checks it both built and in dev.

## Not a workspace member

It is left out of `pnpm-workspace.yaml` on purpose. A workspace link would resolve ogygia's own Kit 2
install next to the app's Kit 3. That is also why:

- `ogygia` in `package.json` is the placeholder `OGYGIA_TARBALL`. The spec swaps in the packed
  tarball. Leave the placeholder as it is.
- Its versions are pinned inline, not from the catalogs (no catalog reaches a non-member).
- Do not run `pnpm install` in this folder.

## Run

```bash
pnpm --filter palaestra e2e kit3
```

Not to be confused with `internal/kit-sources`, which only installs Kit 3's source for a unit test.
