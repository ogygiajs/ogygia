# @ogygia/postrender

Kit's prerender, at request time, for [ogygia](https://ogygiajs.dev). A page whose render read nothing personal is stored on its first request, and later visitors get the stored bytes until an invalidation clears them. Kit, your loads and Svelte never run on a hit. `render: 'deferred'` holes inside a stored page stay per visitor.

## Install

`postrender()` needs `dataShake()` listed beside it; without it the build fails with `plugin_needs_plugin`.

```bash
pnpm add @ogygia/postrender @ogygia/datashake
```

```ts
// vite.config.ts
import { sveltekit } from '@sveltejs/kit/vite';
import { ogygia } from 'ogygia/vite';
import { postrender } from '@ogygia/postrender/vite';
import { datashake } from '@ogygia/datashake/vite';
import { defineConfig } from 'vite';

export default defineConfig({
	plugins: [ogygia(), postrender({ ttl: 86400 }), datashake(), sveltekit()]
});
```

`postrender()` needs `datashake()` beside it; without it the build fails, naming the line to add.

```ts
// src/hooks.server.ts: postrender's handle goes BEFORE ogygia's
import { sequence } from '@sveltejs/kit/hooks';
import * as ogygia from 'ogygia/server';
import Redis from 'ioredis';
import { REDIS_URL } from '$env/static/private';
import { postrender, ValkeyStore } from '@ogygia/postrender';

export const handle = sequence(
	postrender.handle({ store: new ValkeyStore(new Redis(REDIS_URL)) }), // ioredis only, see #2298
	ogygia.handle()
);
```

With no `store`, pages are kept in an in-process memory store.

## Use

A route opts out in Kit's own `config` (layouts merge into pages, the page's key wins). Opt out every page whose content depends on who is signed in: reading the session cookie alone doesn't keep it out of the store. Opt out `csr = true` routes too for now: their data requests are answered with the stored HTML (#2299). Behind a CDN, also set `cache-control: private, no-store` on opted-out personal pages, since postrender sets none on an opted-out route (#2300).

```ts
// src/routes/account/+page.server.ts
import type { PageServerLoad } from './$types';

export const config = { postrender: false };

export const load: PageServerLoad = ({ locals, setHeaders }) => {
	setHeaders({ 'cache-control': 'private, no-store' });
	return { name: locals.user?.name ?? null };
};
```

`postrender({ default: false })` makes it opt-in: a page or layout then sets `config = { postrender: true }`.

```ts
// a CMS webhook endpoint
await postrender.invalidate('/blog/hello');             // one URL, exactly as keyed
await postrender.invalidateWhere({ prefix: '/blog/' }); // a subtree
```

The key is the decoded pathname only: it ignores the host, and an encoded slash (`%2F`) collides with a real one (#2300). A stored page also loses every header your app or Kit set except `content-type`, Kit's CSP included (#2297); it keeps postrender's own `cache-control`, `etag`, `last-modified` and edge headers. Don't combine it with `router: { serverDelta: true }` yet: the partial SPA render is stored as the page (#2300). Read [what gets stored](https://ogygiajs.dev/docs/postrender/what-gets-stored) before turning it on.

Docs: [@ogygia/postrender](https://ogygiajs.dev/docs/postrender/overview), [what gets stored](https://ogygiajs.dev/docs/postrender/what-gets-stored) and [clearing stored pages](https://ogygiajs.dev/docs/postrender/invalidate).
