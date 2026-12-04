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
- `render(elements, ctx)`: once per chunk of the page and once per region answer, plus one call for repeats when the render took an id (see [`ctx.id()`](#ctxid)), one result per element, in order: `{ html, sheets }` or the HTML string. `ctx` is `{ kind, csr, url, event, signal, id }`.
- `hold`: elements inside a matched one that `render` never sees (see [Holding elements back](#holding-elements-back)).
- `holdContent`: elements inside a matched one whose children `render` never sees; the element itself is rendered (same section).
- A sheet's `usedBy`: the elements whose shadow root needs it (see [Sheets](#sheets)).
- An element that fails goes out as ogygia rendered it, said with a code (`rewrite_element_failed`, `rewrite_marks_lost`, `rewrite_held_lost`, `rewrite_held_unclosed`). An element the browser may build apart from its markup is rendered but not restored (`rewrite_host_unplanned`). A `match`, `hold` or `holdContent` test that throws fails only the matched element it was asked about (`rewrite_element_failed`); the rest of the response renders.
- `rewrite({ page: (html, ctx) => html })` rewrites the whole document or answer instead, and has `.html(str)` for a plain string.
- List rewrites before `ogygia.handle()`. Several run in the order listed.

### `ctx.id()`

A new id on each call, for an `id` your render writes and the `for` or `aria-*` that names it. It is unique within the page, parts it loads later included: a document response counts `"1"`, `"2"`, …, and a region answer or a page the router fetches puts a short random prefix of its own in front (`"k3x9ab2-1"`), so its ids never clash with the page's (whose held regions stay) or another answer's. Equal elements in one call are rendered once, unless that render took an id: then ogygia renders each repeat again, in a second call, so every element has ids of its own. A render cached across responses replays the ids of the response that rendered it. An id never holds a `.`, `--` or whitespace and is never `"0"` (counting starts at 1), so it can go in an HTML comment or a marker split on `.`. `ctx.id()` may be called after `render` resolved, while the request lasts: it goes on counting.

### Holding elements back

`hold` names elements inside a matched one that `render` never sees: markup your renderer must not touch, like a Svelte island in a card's slot. It takes the same forms as `match` (on any tag name), or a test that also gets `el.restored`, to hold only the elements ogygia restores: `hold: (name, el) => el.restored && name === 'x-panel'`.

```ts
rewrite({ match: 'x-', hold: ['x-panel'], render });
```

- Before `render`, each outermost held element inside a matched one (never the matched element itself) is swapped for `<og-held og-i="N"></og-held>`, N from 0 in each element. So `el.html` is the same whatever the held elements hold, and a cache can key on it.
- After `render`, each element goes back where its mark is, wherever the render moved it (into a slot, say). Attributes the render wrote on the mark go on the element: the render's value wins, and `class` tokens are joined. A mark may not carry `on…` handlers or ogygia's marks (refused like a sheet's `attrs`, `rewrite_element_failed`), and stays empty (whitespace aside; `<og-held og-i="0"/>` with or without its end tag counts as empty): a render that writes into one fails the element the same way. An `og-hc` where no content is held, written by the render or already in the page's own markup, fails it with `rewrite_held_lost`.
- A mark the render dropped, wrote twice or made up fails the element: it goes out as ogygia rendered it, said as `rewrite_held_lost`.
- A later rewrite sees the held element back in place, and may render it.
- A held element is held up to its own end tag. One that has none before the matched element ends (`<p>a<p>b`, or `<x-panel/>`, which a browser keeps open in HTML) fails the element, said as `rewrite_held_unclosed`: `render` never sees what it holds. A tag closed on itself counts as closed only inside `<svg>` or `<math>`, and not inside their HTML integration points (svg's `<foreignObject>`, `<desc>`, `<title>`; math's `<mi>`, `<mo>`, `<mn>`, `<ms>`, `<mtext>`). An element of the held name inside a held one that leaves out its end tag fails the element too, even where a browser would close it.

`holdContent` (the same forms) holds an element's children instead, and leaves the element to `render`: it keeps an `og-hc="N"` mark of ogygia's (carry it along) and one `<og-held og-i="N"></og-held>` as its only child, numbered with `hold`'s marks. After `render` the children go back inside that element: in place of the mark, or at its start when the render moved the mark away (the moved mark goes). A mark after a tag the render closed on itself in HTML (`<div/>`) is inside that tag to a browser, so it counts as moved. A group of children takes no attributes, so a mark that carries one fails the element (`rewrite_element_failed`), and so does an element mark that carries `og-hc`. A dropped or repeated holding element or mark fails it with `rewrite_held_lost`, and so does a holding element the render closed on itself (`<x-panel og-hc="0"/>`): its children would have no place. Inside held content nothing is held again. The content of a raw-text element (`textarea`, `script`, `style`, `title` and the like) is never held: a mark there is text, not a tag.

### For some requests only

Rewrites are recorded per request, so a handle that calls the rewrite only when it applies is all it takes:

```ts
import type { Handle } from '@sveltejs/kit';

const faq = rewrite({ match: 'x-faq', render });
const faqWhen: Handle = (input) => (isFaq(input.event) ? faq(input) : input.resolve(input.event));

export const handle = sequence(widgets, faqWhen, ogygia.handle());
```

## Elements ogygia restores

An element `render` gets with `restored: true` carries `og-h`. Render its plan: the children inside `<slot>` wrappers, `og-shadow="key …"` naming the sheets for its shadow root, optionally `og-keep="attr …"` and `og-handoff`. Carry every other `og-*` mark along wherever you move a node. ogygia reads these marks as the browser does: after any HTML whitespace or a slash, in any letter case, the first of two with one name. An id counts only as ogygia writes one (`0`, `12`; never `00`, `0x0` or ` 1`): a render that writes another has lost the mark (`rewrite_marks_lost`).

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

### `ogygia:handoff`

An element with `og-handoff="replace"` hears `ogygia:handoff` once, right after its first write removed the server's tree from its root (bubbles, composed, `detail: { host, root }`, like `ogygia:restored`). It runs in the same microtask, so before paint: the place to drop a placeholder style or measure the component's own render. It can come before `ogygia:restored`: an element already defined that writes as it goes in hands off before the restore is done. A copy the morph makes of an element that already handed off never hears it again.

### Sheets

`sheets` are `{ key, css, scope, attrs?, usedBy? }`, each key sent once per response. A key has no HTML whitespace (space, tab, line feed, form feed, carriage return: `og-shadow` splits keys on it); one that does fails the element (`rewrite_element_failed`), a page sheet too. The tags go out in the order below: in the head while it is open, else all inline before the chunk's first rewritten element, or, when that element is inside a `<template>` or a declarative shadow root, right after the template closes, in this chunk or a later one, ahead of that chunk's own (the stand-in style and the first-load mark go by the same rule). A region answer's go inline, moved into the head by the runtime. `scope: 'page'` is a `<style>` the document applies, `scope: 'shadow'` a `<template>` it does not; `og-shadow` may name either. `attrs` are written on the tag (a `media`, a library's marker), values escaped; a name that is not plain, an `on…` handler, ogygia's marks (`og-…`, `data-og-…`, `data-ogygia-…`, `ogygia-…`), `is`, a name that starts with `xmlns`, and `shadowroot…` are refused (the element fails, `rewrite_element_failed`). A shadow root that adopts the sheet keeps its `media`. A `nonce` there is the rendering request's: it fits a document response's own sheets, not a region answer's or an incoming page's, which go into the page's head under the page's nonce.

A component library renders nested components inside a component's own tree, and each restored root then needs their sheets too. `usedBy` says which elements need a sheet: a tag name (`'x-button'`, or one with a dot like `'x-a.b'`), a class (`'.sc-x-button'`), `'*'` (every restored element whose render wrote an `og-shadow`), or a list of them.

```ts
{ key: 'x-button', css, scope: 'shadow', usedBy: ['x-button', '.sc-x-button'] }
```

When the response sends a restored element, ogygia looks through its own tree (what its shadow root will hold, not the children Svelte gave it) and adds to its `og-shadow` the key of each sheet that names an element there, after the keys your render named, without repeats, in the order the sheets were declared. That order is one rule for a region answer, a page the router fetches and each chunk of a document: rewrite order first (every sheet of the first rewrite before any of the second), then page order within a rewrite. The first sheet of a key in that order is the one sent and the one whose `usedBy` counts, except that a key an earlier chunk already sent keeps that sheet (it is out). A sheet counts once any render of the response declared it, in any rewrite, in this chunk or an earlier one (a later chunk's sheet does not reach an element already sent). Only tag names and single classes: no other selectors. `usedBy` and `attrs` go together: the sheet keeps its attributes on its tag. A `usedBy` of another shape fails the element (`rewrite_element_failed`).

## Testing

```ts
const r = await components.check(markup, { kind: 'region' });
expect(r.failed).toEqual([]);
expect(r.mismatches).toEqual([]);
```

`.check(html, { kind, csr })` runs the round trip: mark, your render, settle, then (with a DOM) restore and compare each restored element with Svelte's original. It restores into a document of its own and leaves nothing in the page running the test.

Docs: [Rewrite](https://ogygiajs.dev/docs/rewrite/overview).
