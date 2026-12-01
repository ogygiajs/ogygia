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
	render: (elements) => elements.map((el) => renderElement(el.html))
});

export const handle = sequence(components, ogygia.handle());
```

`rewrite({ match, render })` renders the custom elements `match` picks, a batch per chunk of the page and one per region answer. `rewrite({ page })` gets the whole document or region answer as one string. Every rewrite has `.check(html, options)`, the whole round trip on one piece of markup, for a test.

Docs: [Rewrite](https://ogygiajs.dev/docs/rewrite/overview).
