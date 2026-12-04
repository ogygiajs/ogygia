# @ogygia/router

The server router for [ogygia](https://ogygiajs.dev): SvelteKit's routing model as values. Pages, layouts, loads, actions, endpoints and streamed pages in one typed table, with `App['/path']` types and no codegen. It also ships a typed fetch client for your endpoints.

## Install

```bash
pnpm add @ogygia/router
```

```ts
// vite.config.ts
import { ogygia } from 'ogygia/vite';
import { router } from '@ogygia/router/vite';

export default defineConfig({
	plugins: [ogygia(), router(), sveltekit()]
});
```

The plugin links the CSS of every component the table's pages render.

## Use

```ts
// src/lib/router.ts
import { routes, page } from '@ogygia/router';

export const router = routes({ '/': page(Home), '/docs/[slug]': page(Doc, { load }) });
export type App = typeof router.$infer;
```

```ts
// src/hooks.server.ts
import { sequence } from '@sveltejs/kit/hooks';
import * as ogygia from 'ogygia/server';
import { router } from '$lib/router';

export const handle = sequence(ogygia.handle(), router.handle);
```

The typed client is `api<App>(base)` from `@ogygia/router/api` (browser-safe).

Docs: [The server router](https://ogygiajs.dev/docs/router/overview), which links a page for each task: [serving a table](https://ogygiajs.dev/docs/router/serve), [routes](https://ogygiajs.dev/docs/router/routes), [pages and layouts](https://ogygiajs.dev/docs/router/pages), [loads](https://ogygiajs.dev/docs/router/loads), [form actions](https://ogygiajs.dev/docs/router/forms), [endpoints](https://ogygiajs.dev/docs/router/endpoints) and more.
