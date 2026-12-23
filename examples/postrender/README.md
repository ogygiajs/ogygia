# postrender examples

Three copies of one small blog, each with the page store in front of a different CDN. A post reads
nothing about the visitor, so it is kept at origin and at the edge. The account page reads who you
are, so no tier keeps it. A CMS webhook evicts a post when it changes.

You don't need a CDN account to run them. `scripts/edge-local.ts` runs the app's real edge half on
this machine with `emulate()` from `@ogygia/postrender/testing`: the CDN's cache, its runtime and
its API are emulated, and origin sits behind real TLS that the CDN's client certificate proves.

| app           | port | the edge half                                                                                     |
| ------------- | ---- | ------------------------------------------------------------------------------------------------- |
| `cloudflare/` | 3161 | a Worker (`src/edge/worker.ts`) over the Cache API; Authenticated Origin Pulls prove it to origin |
| `akamai/`     | 3162 | an EdgeWorker (`src/edge/main.ts`) keying the property cache; mTLS Edge Server to Origin          |
| `cloudfront/` | 3163 | two CloudFront Functions (`src/edge/functions.ts`) reading a KeyValueStore; origin mTLS           |

## Run one

```sh
pnpm install && pnpm build:lib      # at the repository root
cd examples/postrender/cloudflare
pnpm e2e                            # build, run behind the emulated CDN, drive it in a browser
```

`pnpm e2e` sets the environment a deploy would (see `playwright.config.ts`). To look around
yourself, set the same variables, then `pnpm build && pnpm edge`, and open the port above. Each
answer carries `x-og-emulator: hit` when the edge served its own copy.

The browser suites run in CI with every other package's (`the rest` e2e slice), and `pnpm check`
type-checks each app.
