# flags examples

Four SvelteKit apps, each wiring `@ogygia/flags` one way, each with its own app tests (`pnpm test`)
and browser suite (`pnpm e2e`). They use the workspace's packages (`workspace:*`) and make no network
call: every vendor here is a stand-in that answers in-process.

| app               | port | what it shows                                                                                                                                                                                                       |
| ----------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sample/`         | 3141 | the whole wiring: `defineFlags`, the instance as a vary owner in `ogygia.handle`, `flags.read(event, …)` in a load and in a server island, the router's `when(newNav, …)` and `page(hero.pick(…))`, `checkCatalogs` |
| `experiment/`     | 3142 | two experiments in one layer, an instance holdout, exposures to a `track` sink, a conversion with `flags.track`                                                                                                     |
| `openfeature/`    | 3144 | `openfeature()` over a local OpenFeature provider, `ofrep()` over a local OFREP service, and the declarations deciding where neither answers                                                                        |
| `vendor-adapter/` | 3143 | `acmeFlags()`, a vendor adapter written from scratch (decide, context, track, catalog), its `adapterContract` tests and catalog drift                                                                               |

## Run one

```sh
pnpm install && pnpm build:lib      # at the repository root
cd examples/flags/sample
OGYGIA_SECRET=… FLAGS_SECRET=… pnpm dev   # `sample` reads both; the others need neither
pnpm test                           # its app tests (vitest)
pnpm e2e                            # build, serve and drive it in a browser (Playwright)
```

The browser suites run in CI with every other package's (`the rest` e2e slice), and `pnpm check`
type-checks each app and runs its tests.
