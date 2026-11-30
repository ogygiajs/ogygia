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

`rewrite()` in vite.config takes no options. Without it every request fails with `rewrite_plugin_missing`.

## A rewrite is a Kit handle

```ts
// src/hooks.server.ts
import { sequence } from '@sveltejs/kit/hooks';
import * as ogygia from 'ogygia/server';
import { rewrite } from '@ogygia/rewrite';

const components = rewrite({
	match: 'x-',
	async render(elements, ctx) {
		const out = await renderBatch(elements.map((el) => el.html), { signal: ctx.signal });
		return out.map((r) => ({ html: r.html, sheets: r.sheets }));
	}
});

export const handle = sequence(components, ogygia.handle());
```

- `match`: a tag prefix, a list of tags, or a test on the name. Only the outermost match goes to `render`.
- `render(elements, ctx)`: once per chunk of the page and once per region answer, one result per element, in order: `{ html, sheets }` or the HTML string. `ctx` is `{ kind, csr, url, event, signal }`.
- An element that fails goes out as ogygia rendered it, said with a code (`rewrite_element_failed`, `rewrite_marks_lost`).
- `rewrite({ page: (html, ctx) => html })` rewrites the whole document or answer instead, and has `.html(str)` for a plain string.
- List rewrites before `ogygia.handle()`. Several run in the order listed.

### For some requests only

Rewrites are recorded per request, so a handle that calls the rewrite only when it applies is all it takes:

```ts
import type { Handle } from '@sveltejs/kit';

const faq = rewrite({ match: 'x-faq', render });
const faqWhen: Handle = (input) => (isFaq(input.event) ? faq(input) : input.resolve(input.event));

export const handle = sequence(widgets, faqWhen, ogygia.handle());
```

## Elements ogygia restores

An element `render` gets with `restored: true` carries `og-h`. Render its plan: the children inside `<slot>` wrappers, `og-shadow="key …"` naming the sheets for its shadow root, optionally `og-keep="attr …"` and `og-handoff`. Carry every other `og-*` mark along wherever you move a node.

### `og-handoff`

How the restored root is handed to the component:

- `adopt` (the default): the server's tree stays for the component to hydrate or keep.
- `replace`: the server's tree is a placeholder. The first time the component writes into the root once it is upgraded, ogygia removes the nodes it moved in from your render that are still directly in the root (a component that wraps or moves them keeps them). That runs in the mutation observer's microtask after the write, so before paint. The sheets stay. Use it for a library that renders into the root it finds (`this.shadowRoot ?? this.attachShadow()`) next to whatever is there.

A write counts when it adds a node to the root while the element is defined, as seen when the observer's callback runs. The root is watched from the moment it holds your tree, before a region answer or an incoming page goes in, so an element already defined that renders as it goes in hands off before `ogygia:restored`. Nodes added to an element's root while its own `ogygia:restored` event is dispatched are the listener's and never count, even when a listener defines the element or makes its component render then. To hand off from a listener, make the component render after the event, for example in `queueMicrotask(() => …)`. Nodes added to another element's root during that event count for that element. Nodes another script adds before the element's `customElements.define()` in the same task do count. Any other value, an empty one too, is `adopt`, said once per element name and value as `restore_handoff_unknown`.

### `ogygia:restored`

Each restored element hears `ogygia:restored` once the whole restore is done (bubbles, composed, `detail: { host, root }`), in restore order: an element inside another before the one it is in, sibling elements in reverse document order. The root holds the server's tree and its sheets; the element's light DOM is Svelte's again, and its attributes are Svelte's plus `og-keep` (and, on a custom element, the class tokens your render added).

- A region answer's or an incoming page's elements hear it once they are in the page (one not in it within about 30 s never does). An element already defined is upgraded as it goes in, so its component has run by then (with `replace`, its first write has handed off).
- The document's own elements are restored while the page parses, before module scripts, and the event is not replayed: register the listener in a classic script in `<head>` (`ogygia.script(() => document.addEventListener('ogygia:restored', …))`).
- In browsers that can make one, a root restored onto an element that is not defined yet is declarative, and so is every root of a region answer's or an incoming page's elements (they are restored before they go in, and the copy a morph inserts gets one too), so a component that always calls `attachShadow()` gets it back emptied. Listen for this event rather than hooking `attachShadow`, which sees only the roots made through it (an element of the page that is defined already, or any element where no declarative root can be made).
- A morph that keeps the element already in the page fires no event for the answer's copy of it.

### Sheets

`sheets` are `{ key, css, scope, attrs? }`, each key sent once per response. `scope: 'page'` is a `<style>` the document applies, `scope: 'shadow'` a `<template>` it does not; `og-shadow` may name either. `attrs` are written on the tag (a `media`, a library's marker), values escaped; a name that is not plain, an `on…` handler, ogygia's marks (`og-…`, `data-og-…`, `data-ogygia-…`, `ogygia-…`), `is`, a name that starts with `xmlns`, and `shadowroot…` are refused (the element fails, `rewrite_element_failed`). A shadow root that adopts the sheet keeps its `media`. A `nonce` there is the rendering request's: it fits a document response's own sheets, not a region answer's or an incoming page's, which go into the page's head under the page's nonce.

## Testing

```ts
const r = await components.check(markup, { kind: 'region' });
expect(r.failed).toEqual([]);
expect(r.mismatches).toEqual([]);
```

`.check(html, { kind, csr })` runs the round trip: mark, your render, settle, then (with a DOM) restore and compare each restored element with Svelte's original. It restores into a document of its own and leaves nothing in the page running the test.

Docs: [Server transforms](https://ogygiajs.dev/docs/app/server-transforms).
