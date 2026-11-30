# @ogygia/rewrite

An app's own pass over the HTML [ogygia](https://ogygiajs.dev) sends: a web-component server render, a translation proxy, a tool that edits markup. The pass may move Svelte's markup; ogygia marks the HTML before it, records what it moved after it, and puts it back in the browser before anything hydrates. Apps without such a pass don't install this package and ship none of it.

## Install

```bash
pnpm add @ogygia/rewrite
```

```ts
// vite.config.ts
import { ogygia } from 'ogygia/vite';
import { rewrite } from '@ogygia/rewrite/vite';

export default defineConfig({
	plugins: [ogygia(), rewrite(), sveltekit()]
});
```

```ts
// src/hooks.server.ts
import { sequence } from '@sveltejs/kit/hooks';
import * as ogygia from 'ogygia/server';
import { rewrite } from '@ogygia/rewrite';

const components = rewrite({
	match: 'x-',
	async render(elements, ctx) {
		return elements.map((el) => ({ html: renderElement(el.html), sheets: [] }));
	}
});

export const handle = sequence(components, ogygia.handle());
```

A rewrite of the whole document (or region answer) takes `{ page }`:

```ts
import { rewrite } from '@ogygia/rewrite';
import type { RewriteContext } from '@ogygia/rewrite';

export const translate = rewrite({
	page: (html: string, { kind }: RewriteContext) => translateHtml(html, { fragment: kind === 'region' })
});
```

Docs: [Server transforms](https://ogygiajs.dev/docs/app/server-transforms).
