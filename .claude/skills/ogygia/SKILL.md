---
name: ogygia
description: Use when writing or changing code that uses ogygia (SSR islands for SvelteKit) — islands, regions, wake/render import attributes, held regions, content collections, site(), markdown, the SPA router, the server router (routes/page/$infer), fragment federation (expose/mount), experiments & feature flags, streamed pages, cross-island state/context, or packaging islands in an npm dependency. Read BEFORE inventing a workaround — nearly every "hard" problem here has a one-line primitive, and the complicated solution is usually the wrong one.
---

# ogygia — SSR islands for SvelteKit

Astro-style islands on stock SvelteKit (no Kit patches). Pages ship as server HTML with `csr = false`; only marked components get JS. The runtime is a small custom element (`<ogygia-region>`) plus only the features the app uses (~8 KB min+brotli for a load-only app). Not a new framework — it sits on Kit; remote functions, form actions, async Svelte all work.

**The one mental model:** ogygia has ONE primitive, the **region** — a piece of the page with its own rendering and waking rules. Everything (island, lake, server island, held region, content body, block, federated fragment) is the same envelope with different dial settings. If you understand the two dials, you understand all of it.

## The two dials (import attributes)

Marked on a component import: `import X from './X.svelte' with { … }`. A NAMED import takes it too (barrels, packages): `import { Search } from '@ogygia/content' with { wake: 'idle' }`, aliased with `as`; the entry imports the named export, identity keys on `spec#Export`. One `with` covers EVERY name in its braces: different schedules and non-components (helpers, stores, constants) go on separate lines. A marked name used as a non-component (called, `.x`, spread, `typeof`, text, `{@render}`, action), and a mark on `import * as` / `import type` / a bare import, are build errors. `import.meta.og.asRegion` is gone (a type error): mark the import itself.

| Key      | Question                                                                                  | Values                                                                                                                                                                                                                           |
| -------- | ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `render` | Where/when does the HTML come from?                                                       | `'static'` (default, inline in the page's SSR pass) · `'deferred'` (fetched later from a signed endpoint) · `'live'` (baked, revalidates in background)                                                                          |
| `wake`   | When does an island's JS run (static) / when does a live region revalidate?               | `'load'` · `'idle'` · `'visible'` · `'interaction'` (first pointer/key/focus inside wakes it) · `'(media query)'` · `'none'` (frozen — a lake)                                                                                   |
| `fetch`  | When does a `render: 'deferred'` hole's HTML arrive? Pairs with `render: 'deferred'` only | `'load'` (default) · `'idle'` · `'visible'` · `'interaction'` (an **on-demand hole** — first hover/focus/touch inside fetches it, morphed in) · `'(media query)'`. `render: 'deferred'` + `wake` fails the build — write `fetch` |
| `region` | Held-across-a-boundary marker (registries the transform can't see into)                   | `'raw'` (only value)                                                                                                                                                                                                             |
| `keep`   | Island keeps its live node + `$state` across SPA navigation                               | a name (unique per class of thing)                                                                                                                                                                                               |
| `preset` | Named bundle from `ogygia({ presets })`                                                   | preset name (literal)                                                                                                                                                                                                            |
| `margin` | IntersectionObserver rootMargin for `visible`                                             | e.g. `'200px'`                                                                                                                                                                                                                   |

## Choose the right primitive (decision table)

| You need                                                                          | Use                                                                                                                                                                  | Not                                                                  |
| --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Interactive widget (counter, menu, form)                                          | `with { wake: 'load' \| 'visible' \| … }`                                                                                                                            | wrapping the page in one island                                      |
| Static content — not inside an island                                             | nothing. Unmarked markup is free server HTML                                                                                                                         | an island "to be safe"                                               |
| Heavy static subtree INSIDE an island (prose, chart, code)                        | `with { wake: 'none' }` (lake)                                                                                                                                       | letting it compile into the island bundle                            |
| Request-specific but NOT interactive HTML (greeting, unread count, slow upstream) | `with { render: 'deferred' }` (server island) + `ogygiaFallback` snippet                                                                                             | a client island that fetches                                         |
| Personalized AND interactive                                                      | server island whose own `.svelte` file contains a nested `wake` island                                                                                               | stacking both dials on one import                                    |
| Server picks WHICH component (search results, mixed feed, SDUI)                   | held region: `region(Comp, props)` returned from a remote, rendered `<Region of={…}>`                                                                                | client-side branching over imported components                       |
| Slow data below the fold, paint the rest NOW                                      | streamed page `page(async function* …)` or a late region: promise handed to `<Region of={p}>` + `placeholder` snippet                                                | client fetch-on-mount                                                |
| A whole app section owned by another team/deploy                                  | federation: `federate({ peers })` then `'/cms/[...rest]': mount(cms)` in the shell's routes table; the MFE `federate({ expose })`s its router                        | iframes, module federation                                           |
| A/B test, rollout, kill switch, or flag, zero client JS                           | `defineFlags()` from `'@ogygia/flags'`, members read with `await flags.read(event, { hero })`, `hero.pick({...})` as a page slot; `openfeature()`/`ofrep()` adapters | client-side bucketing / a vendor SDK in the bundle                   |
| Calling your own endpoints with types                                             | `api<App>()` from `'@ogygia/router/api'`                                                                                                                             | hand-rolled fetch + casts                                            |
| Run client code, render nothing (telemetry, listeners, store boot)                | boot island: headless component whose job is its `$effect`                                                                                                           | `onMount` in the page (dead code on csr=false)                       |
| Code that must run BEFORE first paint (theme, font kickoff)                       | `{@html script(fn, ...args)}` from `'ogygia'` in `<svelte:head>`                                                                                                     | hand-rolled `<script>` strings                                       |
| JS chunk that downloads only after a click                                        | plain `await import('./Widget.svelte')` (no attributes) inside a host island — mounts a regular component                                                            | `import('X.svelte', { with: { wake } })` — **build error by design** |
| Delay a real island until click                                                   | keep the static marked import, gate `<X />` with `{#if}`                                                                                                             | dynamic import tricks                                                |
| Share live state between two known islands                                        | wired class passed as a prop (see boundary laws)                                                                                                                     | store libraries, events, DOM hacks                                   |
| Value for many islands down a subtree (theme, user, cart)                         | `const [get, set] = createContext<T>('name')` from `'ogygia'` / `<Provide values={…}>` / drop-in `setContext`                                                        | prop drilling every island                                           |
| Set of typed content (docs, blog, CMS)                                            | `content({ loader, schema })` in a `.server.ts`                                                                                                                      | hand-rolled `import.meta.glob` plumbing                              |
| A corpus that reads as a _site_ (nav, search, prev/next, shell)                   | `site({ outline })` + `remotes()`                                                                                                                                    | assembling nav/search by hand                                        |
| CMS/visual-builder page tree                                                      | `blocks(source, registry)` + `import.meta.og.regions('./blocks/*.svelte')`                                                                                           | N hand-written imports                                               |
| Static page + per-visitor holes at CDN speed                                      | `export const prerender = true` + `render: 'deferred'` holes (PPR)                                                                                                   | SSR-per-request                                                      |
| Shipping islands/route tables in an npm package                                   | `"ogygia": { "files": […] }` in the dep's package.json (see Packaging)                                                                                               | asking apps to scan node_modules                                     |

## Wiring (once per app)

- `vite.config.ts`: `plugins: [ogygia(), sveltekit()]` — **ogygia() must come before sveltekit()**.
- `src/routes/+layout.ts`: `export const csr = false;` (per route or app-wide; islands also work on `csr = true` Kit pages — there Kit owns navigation and hydrates them inline, and a marked component's client wrapper is LAZY: only islands the document rendered load before Kit hydrates, so a block registry imported by a csr=true route links only what it rendered).
- `hooks.server.ts`: `export const handle = ogygia.handle()` from `'ogygia/server'` — serves the signed endpoint for `deferred`/`live`. Compose with `sequence()`.
- **Request model (opt-in, cache keys):** `ogygia.handle({ visitor, vary: { cookies, headers, query, inert, owners }, vid })`. Pass none of them and every answer is byte-identical to before. Every input a render reads is a _vary_: KEYED when listed (`vary.cookies: ['locale']` → one stored copy per value) or owned by a plugin that recomputes it (`vary.owners: [flags.owner]`), else PER-VISITOR (never shared). `vary.query: ['page']` makes those params part of the stored resource (other params: not stored); `vary.inert: ['_ga*']` = cookies no render reads (read anyway → `inert_cookie_read`). `visitor: (e) => ({ sub }) | null` runs once per request chain; read it in loads with `visitor(event)` from `'ogygia/server'` (a per-visitor read; `bot: true` = never an exposure). Core alone writes `cache-control` then (the verdict): a keyed answer is `private` unless the edge proved its key (mTLS + `og-key`); an answer that sets a cookie through an owner's `persist` is `private, no-store`. NEVER `setHeaders({ 'cache-control': 'public…' })` to "fix" a private keyed page, and never `cookies.set` an owner's state: it is persisted at the answer (a change after a stream started → `state_after_answer`; await the read in the load). `og-vid` (browser id) mints only when a plugin asks and `vid.requires` consent is there; an edge mints it with `vidLine()` from `'ogygia/edge-cookie'`. Docs: /docs/core/request-model, /docs/core/caching.
- **A post-render HTML pass (a web-component server render, a proxy, an editor) is a `rewrite()` handle from `'@ogygia/rewrite'` (a dependency of its own), listed before `ogygia.handle()` in `sequence()`, with `rewrite()` from `'@ogygia/rewrite/vite'` (no options) beside `ogygia()`** (missing: `rewrite_plugin_missing`; listed after ogygia: `rewrite_after_ogygia`; `ogygia.handle({ transform })` throws `handle_transform_moved`), NEVER the app's own `transformPageChunk` (it never reaches hole answers, and its reshaping of island markup breaks hydration). Custom elements: `rewrite({ match: 'x-' | ['x-a'] | (name) => bool, async render(elements, ctx) { return elements.map((el) => ({ html, sheets })) } })`, one plain async call per chunk with that chunk's outermost matches (`el.name`, `el.html` with marks numbered from 0 so a cache can key on it, `el.restored`), one result per element in order; `ctx` is `{ kind, csr, url, event, signal, id }` (`ctx.id()`: a page-unique id for an `id`/`for`/`aria-*`, `"1"`, `"2"`… in a document, behind a random per-answer prefix in a region answer or a router-fetched page; equal elements of one batch render once unless that render took an id, then each repeat renders again with its own). `hold: <same forms as match>` keeps elements inside a matched one from `render`: each outermost one becomes `<og-held og-i="N"></og-held>` (N from 0 per element, so `el.html` stays cacheable) and goes back where the render left the mark (attributes on the mark merge onto it, render's value wins, `class` joined; `on*`/ogygia marks fail the element); a mark dropped, doubled or unknown fails the element with `rewrite_held_lost`, a held element with no end tag of its own (`<p>a<p>b`, `<x-panel/>` outside svg/math) with `rewrite_held_unclosed`, a throwing `match`/`hold`/`holdContent` test fails only its element (`rewrite_element_failed`); `hold` may also be `(name, el) => el.restored && …`. `holdContent` (same forms) holds an element's CHILDREN: the element stays with `og-hc="N"` and one mark as its only child, and its children go back inside it after render (in place of the mark, or at its start if the mark was moved; mark attributes refused). Sheets `{ key, css, scope: 'page' | 'shadow', attrs?, usedBy? }` (`usedBy: 'x-button' | '.sc-x-button' | '*' | [...]`: each restored host whose OWN tree (its shadow root's, not Svelte's children) has a match gets the key appended to its `og-shadow`; only sheets declared so far in the response count, any rewrite, earlier chunks too; tag names and single classes only) go out once per key, in rewrite order then page order (head while open; after it inline before the chunk's first rewritten element, NEVER inside a `<template>` or declarative shadow root: right after the outermost template closes, in this chunk or a later one; the first sheet of a key in that order wins); a key holds no HTML whitespace (space, tab, LF, FF, CR: `og-shadow` splits on it), else the element fails (`rewrite_element_failed`), page sheets too; `og-shadow` may name a key of either scope (`scope` only says whether the document applies it too); `attrs` (a `media`, a marker) are written on the `<style>`/`<template>` tag, escaped (a shadow root adopting the sheet keeps its `media`; a `nonce` is the rendering request's, so it never fits a region answer's or router page's sheet, which moves into the page's head) — a non-plain name, `on*`, `og-*`/`data-og-*`/`data-ogygia-*`/`ogygia-*`, `is`, `xmlns*`, `shadowroot*` fails the element (`rewrite_element_failed`). A failed batch is retried per element; what still fails ships as ogygia rendered it with a coded warning (`rewrite_element_failed`, `rewrite_marks_lost`, `rewrite_held_lost`, `rewrite_held_unclosed`), never thrown; an element whose children the browser may build apart from the markup (content moved out of a table, a formatting element reopened, a stray end tag) renders but is not restored (`rewrite_host_unplanned`); an element split across streamed chunks ships unrendered. Whole page: `rewrite({ page: (html, ctx) => html })` (holds the document; `.html(str)` outside a request). Several rewrites run in order on one marking. A rewrite for some requests only needs no option: wrap it, `const faqWhen: Handle = (input) => (isFaq(input.event) ? faq(input) : input.resolve(input.event))` (steps are recorded per request). An element with `restored: true` carries `og-h`: render its plan only (moved children inside `<slot>` wrappers, `og-shadow="key …"` naming shadow sheets, optional `og-keep="attr …"`, optional `og-handoff="adopt" | "replace"`: `replace` removes the server's tree from the restored root at the upgraded component's first write into it — use it for libraries that do `this.shadowRoot ?? this.attachShadow()` and render beside what the root holds, which otherwise shows twice; the host then hears `ogygia:handoff` once, `detail: { host, root }`, before paint; an unknown value is adopt + `restore_handoff_unknown`). Each restored host hears `ogygia:restored` (bubbles, composed, `detail: { host, root }`) after the whole restore, root holding the server tree + sheets, light DOM and attributes Svelte's; an answer's fires once it is in the page (an already-defined host has upgraded by then and, with `replace`, handed off: the root is watched from its restore, before it goes in; what is added to a host's root during its own event is the listener's, never the component's write, even when the listener defines the element or makes it render: render after the event, `queueMicrotask(() => …)`, to hand off; a render into ANOTHER host's root during that event counts for that host; a morph that keeps the live host fires nothing for the answer's copy); the document's own hosts fire while it parses, never replayed, so register that listener in a classic `<head>` script (`script(() => document.addEventListener('ogygia:restored', …))`). Roots of not-yet-defined hosts, and every root of a region answer's or router page's hosts (restored before they go in; a morph's copy gets one too), are DECLARATIVE in browsers that can make one (a component that always calls `attachShadow()` gets it back emptied): never hook `attachShadow` to find restored roots, listen for `ogygia:restored`. Carry every other `og-*` mark along, and never put your own relocation marker between an ogygia mark comment and its node. Test with `await myRewrite.check(html, { kind, csr })` → `{ failed, mismatches, restored, dom }`. No built-in cache; `scanRegions`, `transformMarkup`, `localizeMarks`, `restore` are not exported (`ogygia/markup` is gone). Docs: /docs/app/server-transforms.
- `src/hooks.ts`: `export const transport = { ...ogygia.transport }` — needed only when a held region crosses the wire (remotes, live content).
- `src/ogygia.d.ts`: `/// <reference types="ogygia/types" />` — or svelte-check flags `ogygia:*`. With content, add `/// <reference types="@ogygia/content/types" />` (the loader/code/md macro types).
- **Features beyond regions are PLUGIN PACKAGES**, installed separately; each is a Vite plugin listed ONCE beside `ogygia()`: `plugins: [ogygia(), content(), flags(), postrender(), federation(), router(), devtools(), sveltekit()]`, each factory from `'<package>/vite'` (`ogygia()` finds them there; one listed without `ogygia()` fails the build). `ogygia.handle()` runs every listed plugin's server half, the runtime boots its browser half; the ONE plugin with a hooks line of its own is postrender (`sequence(postrender.handle({ store, edge }), ogygia.handle())` — its live store/edges). Packages: `@ogygia/content` (`content({ markdown, presets })`), `@ogygia/flags` (`flags()`, plus `flags.owner` in `ogygia.handle({ vary: { owners } })`), `@ogygia/postrender` (`postrender({ ttl, default })`; requires `datashake()` from `@ogygia/datashake/vite` listed too, else the build fails with `plugin_needs_plugin`), `@ogygia/federation` (`federation()`), `@ogygia/router` (`router()` — links the CSS of its pages), `@ogygia/devtools` (`devtools({ dock, profiler })`), plus `@ogygia/testing` (test helper, no plugin). All release at ogygia's version. A key `ogygia()` does not have (old ones like `plugins`, `content`, `freeze`, `devtools`, `regions` included) is a build error, `option_unknown`, that lists the keys it has.
- Markdown: `plugins: [ogygia(), content({ markdown: {} }), sveltekit()]` in vite config; `extensions: extensions()` + `preprocess: [vitePreprocess(), ...preprocess()]` (both from `'@ogygia/content/vite'`) in **svelte.config.js** (never inline on `sveltekit()` — Kit would ignore svelte.config.js and hide them from svelte-check). No separate mdsvex plugin ever.
- A server island (`render: 'deferred'`) that takes a loading snippet DECLARES it in its own props: `ogygiaFallback?: Snippet`. This is unavoidable ceremony — svelte-check/language-tools type the ORIGINAL source and ignore preprocessor output for diagnostics (probe-proven; do NOT attempt a preprocessor/type-rewrite workaround, it cannot work at this seam).
- Production env: `ORIGIN` (server-island/command/form POSTs go through Kit CSRF), `OGYGIA_SECRET` (stable HMAC across deploys; required in practice for PPR so old static pages' holes keep verifying).
- To wire an app, follow [Wire ogygia into an app](#wire-ogygia-into-an-app) below; for a docs site, [Scaffold a docs site](#scaffold-a-docs-site). An app gets this skill from its install: `node_modules/ogygia/skill/SKILL.md`, copied to `.claude/skills/ogygia/SKILL.md`.

## Wire ogygia into an app

Make each change yourself, from the app's root. Each step says how to tell it is already done: then skip it, so a second run changes nothing. Merge into a file that is there, never replace it; when you cannot merge, ask the user.

Check first: `package.json` lists `@sveltejs/kit` (if not, this is not a SvelteKit app: stop and say so); the Vite config is `vite.config.ts` or `vite.config.js`; the app is TypeScript when that config is `.ts` or a `tsconfig.json` exists (then the hook files below are `.ts`, else `.js`). Markdown (`.md` / `.svx` content collections, and every docs site) adds `@ogygia/content`: the blocks below include it, so for an app without markdown leave out its lines (each names `@ogygia/content` or calls what a block imports from it) and skip step 3.

1. **`package.json`**: `ogygia` in `dependencies` (and `@ogygia/content` for markdown), both at the same version (every ogygia package releases at ogygia's version). Install with the app's own package manager; the lockfile says which (`pnpm-lock.yaml` pnpm, `yarn.lock` yarn, `bun.lock` or `bun.lockb` bun, otherwise npm). Done when both are listed.
2. **The Vite config**: `ogygia()` first in `plugins`, then `content({ markdown: {} })`, then what was there. Never pass compiler options to `sveltekit()` (Kit then ignores svelte.config.js). An app that passes its Svelte config inline, as `sveltekit({ ... })`, moves it into the svelte config (step 3) first. Done when `ogygia()` is listed.

```ts file=vite.config.ts
import { sveltekit } from '@sveltejs/kit/vite';
import { content } from '@ogygia/content/vite';
import { ogygia } from 'ogygia/vite';
import { defineConfig } from 'vite';

export default defineConfig({
	plugins: [
		ogygia(),
		content({ markdown: {} }),
		sveltekit()
	]
});
```

3. **The svelte config** (markdown only): `extensions()` and `preprocess()` from `'@ogygia/content/vite'`. Spread `...extensions()` into an `extensions` array that is there (or set `extensions: extensions()`), and keep the preprocessor that is there: `preprocess: [vitePreprocess(), ...preprocess()]`. The adapter is the app's own: keep its line. The file is `svelte.config.js`, or `svelte.config.ts` when the app has that one: make the same edits there, with its types. Done when both are spread in.

```js file=svelte.config.js
import adapter from '@sveltejs/adapter-auto';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { extensions, preprocess } from '@ogygia/content/vite';

/** @type {import('@sveltejs/kit').Config} */
const config = {
	extensions: extensions(),
	preprocess: [vitePreprocess(), ...preprocess()],
	kit: { adapter: adapter() }
};

export default config;
```

4. **`src/hooks.ts`**: the transport. With no `transport` export, add it; with one, spread `...ogygia.transport` first into it. When it names another object (`export const transport = theirs;`), write `export const transport = { ...ogygia.transport, ...theirs };`. Never drop the app's own codecs. Done when `ogygia.transport` is spread in.

```ts file=src/hooks.ts
import * as ogygia from 'ogygia';

export const transport = { ...ogygia.transport };
```

5. **`src/hooks.server.ts`**: the handle. With no `handle` export, add it; with one, `export const handle = sequence(theirs, ogygia.handle())` (`sequence` from `'@sveltejs/kit/hooks'`; a `rewrite()` or `postrender.handle()` goes before ogygia's). Done when `ogygia.handle()` is in it.

```ts file=src/hooks.server.ts
import * as ogygia from 'ogygia/server';

export const handle = ogygia.handle();
```

6. **`.gitignore`**: the line below (a folder the build adds and removes; only a killed build leaves it behind). Done when the line is there.

```
**/.ogygia-keep-client/
```

7. **`src/ogygia.d.ts`** (TypeScript only): the type references (the second for markdown). Add only the lines that are missing.

```ts file=src/ogygia.d.ts
/// <reference types="ogygia/types" />
/// <reference types="@ogygia/content/types" />
```

Done: the app's build passes. Then a route with `export const csr = false` ships no JS but its marked components: `import Counter from './Counter.svelte' with { wake: 'load' }`.

## Scaffold a docs site

A docs site with `@ogygia/content`: a collection, the site, its routes and the docs shell. First [wire the app](#wire-ogygia-into-an-app) with markdown. The site's components use top-level `await` and remote functions, so the svelte config also turns on `compilerOptions.experimental.async` and `kit.experimental.remoteFunctions`, merged into what is there:

```js file=svelte.config.js
import adapter from '@sveltejs/adapter-auto';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { extensions, preprocess } from '@ogygia/content/vite';

/** @type {import('@sveltejs/kit').Config} */
const config = {
	extensions: extensions(),
	preprocess: [vitePreprocess(), ...preprocess()],
	compilerOptions: { experimental: { async: true } },
	kit: { adapter: adapter(), experimental: { remoteFunctions: true } }
};

export default config;
```

Rules:

- **An older site stops you.** If `src/lib/docs.ts` or `<mount>/[...slug]/+page.ts` is there, the app has a site from before 0.17. Write nothing. Tell the user how to move it: the collection and `site()` into `src/lib/docs.server.ts`, the remote functions into `src/lib/docs.remote.ts`, as below.
- **Never overwrite a file.** One that is there is kept: list it as kept. The two starter pages are written only when `src/content/docs` has no `.svx` page. One exception: the mount's `+page.svelte` when it is the stock welcome page a new app starts with (an `<h1>Welcome to SvelteKit</h1>` and a link to the Kit docs, nothing else) is replaced, so `/` links to the first page. Any other `+page.svelte` there: ask the user before replacing it.
- **The layout** is the one file the app may already have. Keep it when it imports `@ogygia/content/docs-shell`. Otherwise ask the user before replacing it, or mount the site under a prefix instead.
- **The mount** is the layout's folder: `src/routes` puts the site at `/`. Under a prefix, say `/docs`: put every route file below in `src/routes/docs/` instead, add `base: '/docs',` to `site({ … })`, set `base="/docs"` on `<DocsShell>`, and point the error page's link at `/docs`.
- **The origin** (the sitemap and llms.txt link to it): when the svelte config sets `kit.prerender.origin` to a string, write that and drop the comment. Otherwise keep `'https://example.com'` and tell the user to change it before they deploy.

```ts file=src/lib/docs.server.ts
import { content, outline, site } from '@ogygia/content';

// A docs collection: every file under `src/content/docs` becomes a page. Its id is the path below
// `content/docs` without the extension, so `guides/deploy.svx` is served at `/guides/deploy`.
// This file ends in `.server.ts`, so Kit never lets client code import the collection.
const guides = content({
	loader: import.meta.og.loader.markdown('../content/docs')
});

// `site()` mints the site the server routes and the remote functions read.
export const docs = site({
	outline: outline([{ label: 'Docs', items: guides }]),
	prevNext: 'graph',
	data: {
		title: 'Docs',
		description: 'Your docs, built with ogygia.',
		// Your site's public address: the sitemap and llms.txt link to it. Change it before you deploy.
		origin: 'https://example.com'
	}
});
```

```ts file=src/lib/docs.remote.ts
import { remotes } from '@ogygia/content/server';
import { docs } from './docs.server';

// The remote functions pages and the layout read the site through. Only these cross to the page.
export const { nav, meta, page } = remotes(docs);
```

```svx file=src/content/docs/introduction.svx
---
title: Introduction
summary: What this site is.
---

Welcome to your docs, built with **ogygia**. The page title comes from the
frontmatter above, so start the body at `##`. Every `.svx` file in `src/content/docs`
becomes a page — this one lives at `src/content/docs/introduction.svx`.

## What you get

The shell gives you navigation, full-text search (press `⌘K`), an on-this-page rail,
and light / dark out of the box.
```

```svx file=src/content/docs/getting-started.svx
---
title: Getting started
summary: Add your own pages.
---

Drop a new `.svx` file into `src/content/docs` and it becomes a page. The file path is
the URL: `src/content/docs/guides/deploy.svx` is served at `/guides/deploy`.

## Live components

Because ogygia renders islands, you can place an interactive Svelte component right in
your prose and it hydrates on its own — no client bundle for the rest of the page.
```

```ts file=src/routes/[...slug]/+page.server.ts
import { docs } from '$lib/docs.server';

// The three-file mount: page options are yours; load + entries come off the site.
export const prerender = true;
export const load = docs.load;
export const entries = docs.entries;
```

```svelte file=src/routes/[...slug]/+page.svelte
<script lang="ts">
	import { page } from '$app/state';
	import { Doc } from '@ogygia/content';
	import * as docs from '$lib/docs.remote';

	// csr=false: the body renders in this route's SSR pass, so islands inside the .svx hydrate.
	const view = (await docs.page(page.params.slug ?? ''))!;
</script>

<Doc {view} />
```

```ts file=src/routes/+layout.ts
// ogygia renders server-side islands — opt this subtree out of the SPA client and prerender it.
export const csr = false;
export const prerender = true;
```

```svelte file=src/routes/+page.svelte
<script lang="ts">
	import { nav } from '$lib/docs.remote';

	// `nav()` is plain data — queryable outside the sidebar. Find the first real page to link to.
	const tree = await nav();
	const first = tree
		.flatMap((n) => (n.kind === 'group' ? n.items : [n]))
		.find((n) => n.kind === 'leaf');
</script>

<svelte:head><title>Docs</title></svelte:head>

<div class="og-home">
	<h1 class="og-home-title">Your docs</h1>
	<p class="og-home-lede">Built with ogygia. Edit this page and the sidebar in your project.</p>
	{#if first && first.kind === 'leaf'}
		<a class="og-home-cta" href={first.href}>Start reading → {first.title}</a>
	{/if}
</div>

<style>
	.og-home { max-width: 42rem; margin: 0 auto; padding: 4rem 0; }
	.og-home-title { margin: 0 0 0.5rem; font-size: 2rem; letter-spacing: -0.02em; }
	.og-home-lede { margin: 0 0 1.5rem; color: var(--og-text-dim, #5b6069); }
	.og-home-cta { color: var(--og-accent, #0d9488); font-weight: 600; text-decoration: none; }
</style>
```

```svelte file=src/routes/+layout.svelte
<script lang="ts">
	import DocsShell from '@ogygia/content/docs-shell';
	// Styling is opt-in — import the stock look here, or delete these two lines and bring your own
	// CSS against the `.og-*` hooks.
	import '@ogygia/content/theme.css';
	import '@ogygia/content/shell.css';
	import { meta } from '$lib/docs.remote';

	let { children } = $props();
	const shell = await meta();
</script>

<DocsShell meta={shell} base="" title="Docs">
	{@render children()}
</DocsShell>
```

```ts file=src/routes/search.json/+server.ts
import { docs } from '$lib/docs.server';

export const prerender = true;
export const GET = docs.emit.search();
```

```ts file=src/routes/sitemap.xml/+server.ts
import { docs } from '$lib/docs.server';

export const prerender = true;
export const GET = docs.emit.sitemap();
```

```ts file=src/routes/llms.txt/+server.ts
import { docs } from '$lib/docs.server';

export const prerender = true;
export const GET = docs.emit.llms();
```

```ts file=src/routes/[...slug].md/+server.ts
import { docs } from '$lib/docs.server';

// Every doc, served as raw markdown at `<slug>.md` (great for LLMs and `view source`).
export const prerender = true;
const raw = docs.emit.raw();
export const GET = raw.GET;
export const entries = raw.entries;
```

```ts file=src/routes/search/+page.server.ts
import { docs } from '$lib/docs.server';
import type { PageServerLoad } from './$types';

// No-JS search: the /search page renders results server-side. With JS, the ⌘K palette takes over.
export const prerender = false;
export const load: PageServerLoad = async ({ url }) => {
	const q = (url.searchParams.get('q') ?? '').trim();
	return { q, hits: q ? await docs.search(q) : [] };
};
```

```svelte file=src/routes/search/+page.svelte
<script lang="ts">
	import { SearchPage } from '@ogygia/content';
	let { data } = $props();
</script>

<svelte:head><title>Search</title></svelte:head>

<SearchPage q={data.q} hits={data.hits} />
```

For your own search engine, feed it `await splitSections(entry)` (one `{ heading, text }` per collected heading, plus the lead) or `await stripProse(entry)` (one string). Both take an ENTRY, not its source text, and are async: a `markdown()` page brings the sections its compile already read, so nothing is parsed twice. Never re-strip `await entry.source()` with your own regexes.

```svelte file=src/routes/+error.svelte
<script lang="ts">
	import { page } from '$app/state';
</script>

<div class="og-err">
	<p class="og-err-code">{page.status}</p>
	<h1 class="og-err-title">{page.status === 404 ? 'Page not found' : 'Something went wrong'}</h1>
	<p class="og-err-msg">{page.error?.message ?? 'Unknown error'}</p>
	<a class="og-err-home" href="/">← Back to the docs</a>
</div>

<style>
	.og-err { max-width: 32rem; margin: 0 auto; padding: 6rem 1.5rem; text-align: center; }
	.og-err-code { margin: 0; font-size: 3rem; font-weight: 800; letter-spacing: -0.03em; color: var(--og-text-faint, #9096a1); }
	.og-err-title { margin: 0.25rem 0 0.5rem; font-size: 1.4rem; }
	.og-err-msg { margin: 0 0 1.5rem; color: var(--og-text-dim, #5b6069); }
	.og-err-home { color: var(--og-accent, #0d9488); text-decoration: none; font-weight: 600; }
</style>
```

Done: the build passes and `/` (or the prefix) links to the first page (when you kept the app's own `+page.svelte` there, say so instead). Then tell the user: write pages in `src/content/docs` (the file path is the URL), and tune the site (nav, versions, i18n) in `src/lib/docs.server.ts`.

## The boundary laws (why islands feel different)

Each island is its own hydration root. Props cross by **value** (devalue), never by reference. Everything below follows from that.

1. **Props must serialize**: plain data, `Date`, `Map`, `Set`, `BigInt`, nested — fine. **Functions/callbacks never cross** (no `onSave` props — do the work inside the island or call a remote function).
2. **Children and snippets DO cross — automatically, as region snippets.** Static content freezes to server HTML (ships no JS); a `{#snippet}` whose body needs to wake compiles to its own entry and hydrates on the far side (params supported). Plain wrapper components can forward children into islands — it just works. `region.snippet()` is the manual form (raw-HTML `createRawSnippet` mirror). The `ogygiaFallback` snippet on a server island is the reserved loading slot.
3. **Captured host state is a snapshot.** A host variable read into island markup is serialized once; mutating it inside the island updates nothing (build error on captured writes; dev proxy warns at runtime). Own mutable state inside the island: `let count = $state(props.initial)`. **Store auto-subscriptions obey the same law**: a `$store` read inside a snippet that crosses into an island is auto-captured as the store's VALUE at render time — the compiler rewrites the crossed copy and warns with a file:line trace (silence it by reading the store into a plain host variable outside the snippet). A store OBJECT handed across arrives as a disconnected copy, never live (warned); `$$props` in a crossing snippet is a build error.
4. **Live class across islands = wire codec.** A class opts into crossing as ONE live shared object:
   ```ts
   export class Cart {
     items = $state<string[]>([]);
     static wire = import.meta.og.wire({
       encode: (c: Cart) => $state.snapshot(c.items),
       decode: (items: string[]) => Object.assign(new Cart(), { items }),
       // optional: id: 'cart' → session lifetime (survives SPA nav, tab-scoped);
       // merge: (live, fresh) => { … } reconciles server truth into the live instance (live wins by default)
     });
   }
   ```
   Must be a top-level `export class`. Liveness is identity: every island holding the prop reunites into the same instance; `$state` inside is reactive across all of them. Server never memoizes (no cross-request leaks) — make the instance per request. Related live primitives: `og_derived` (a derived whose recipe crosses and re-derives against the reunified live sources on the far side) from `'ogygia'`, and `SharedState` (cross-fragment shared page store, server-seedable) from `'@ogygia/federation/shared'`; see docs 03-data-state.
5. **Context**: Svelte's tree-`setContext` can't reach inside islands on the client (separate roots). ogygia bridges via the DOM:
   - Typed (preferred): `export const [getRuntime, setRuntime, hasRuntime] = createContext<AppRuntime>('app-runtime')` from `'ogygia'` — Svelte's `[get, set, has]` shape, key `Symbol.for(name)`. Call the setter in a csr=false layout; every region's getter reads it (throws when unset, like Svelte's; `has()` asks). It takes no default: where one is wanted, ask `has()` first.
   - Drop-in: swap `import { setContext } from 'svelte'` → `from 'ogygia'` in a csr=false layout; values reach child islands, read with **unchanged `getContext(key)`**. Flat page root. A key crosses if the browser can rebuild it: a string or `Symbol.for('name')`. A one-off `Symbol()` key or a function value never crosses (dev warns with a code; the build warns on a one-off symbol it sees).
   - Scoped: `<Provide values={{ theme: 'dark' }}>…</Provide>` wraps a subtree (array form merges entries, falsy skipped; `{ [Symbol.for('k')]: v }` works). Shadows the page root on the same key.
   - Values must serialize: plain data, or a **wired class** for a value with methods (`static wire = import.meta.og.wire(…)`) — every region reunites to ONE live instance, on csr=false pages and in lakes on csr=true pages. Bare functions never. Read during island **setup**. A `render: 'deferred'` island renders in isolation on the endpoint — it sees only defaults; put a context reader in a nested `wake` island instead.
6. **Module-level `$state` in a `.svelte.ts` already shares across islands** with zero ceremony (one client chunk = one instance). Reach for `wire` only when the instance is born on the server and handed down as a prop.
   - **`requestEvent()` from `'ogygia'`** reads Kit's `RequestEvent` (`locals`, `cookies`, `url`) inside ANY region's component during SSR — a server island on its endpoint, a lake, an island's server pass — without importing `$app/server` (which Kit's client guard rejects in a component shared with a csr=true page) and without a remote function. Call it during component init, BEFORE the first `await`. Returns `null` in the browser. A server island's own request has no page URL — pass the page's locale/id as a prop when the hole needs it.
   - **`keepFallback()` from `'ogygia'`**: a server island saying "the page's `ogygiaFallback` is right for this visitor" — the endpoint answers 204 (a batch parcel carries a marker), the runtime keeps the fallback DOM and marks the region done: no bytes, no swap. Call it as soon as the hole knows (e.g. `if (!user) keepFallback()`); it throws a signal, nothing after it runs. The shape for personal holes whose fallback is the anonymous markup: the majority of visitors cost 204s, only the logged-in ones a render.
7. `page.data` works inside islands: `$app/state`/`$app/stores` resolve to shims fed by a document-level devalue seed the handle injects (Kit alone leaves them empty under csr=false). The seed ships only when an island reads `$page`. With `datashake()` from `@ogygia/datashake/vite` (data shaking: ship only the data that is read) listed beside `ogygia()` it ships only the top-level `page.data` keys the page's islands read (without it, all of `page.data`; the build pins `page.data.x` reads per island; a read it cannot pin — `page.data` passed whole, aliased, spread, indexed dynamically — ships everything). Read literal keys to keep the seed small. On a Kit-booted (csr=true) document the shims read Kit's REAL `page` instead, through the kit-world thread (two lines appended to Kit's client entry publish it on a global symbol) — so a component shared between an island and a Kit page reads correct `page.data` in BOTH worlds. `$app/navigation` inside islands: prefer `'ogygia/app'` (`goto`, `invalidate`, `invalidateAll`, `preloadData`, `beforeNavigate`, …).

## Held regions and the wire law

`region(Comp, props)` packages a component + props into a value; `<Region of={value} />` renders it. Type-checked at the call site.

- **Marks decide the schedule**: `with { wake: 'load' }` on the import bakes interactivity; `with { region: 'raw' }` bakes nothing (HTML only — zero JS). `region: 'raw'` is for registries where the transform can't see the `region()` call; a direct `region(Comp, …)` of a plain import needs no mark. Per-data schedules: `region(block, data, (d) => ({ wake: d.interactive ? 'load' : undefined }))`.
- **The wire law**: _a region is the only unit of code that crosses; everything else is data; any shape crosses if its leaves are regions._ Arrays, records, nested regions-as-props — the transport walks the value and signs one capability per leaf.
- **`await region(…)` bakes its SSR HTML into the ticket** (paints instantly, no extra fetch). A bare `return region(…)` from an async remote does the same (the language awaits thenables at return). Leaves nested inside containers cross as addresses and fetch on mount. To force a lazy top-level return (CDN-cacheable endpoint): `({ ...r })` — the spread drops the non-enumerable `then`.
- **Loading UI lives on the region.** Pass the **promise** straight to `of` and use the `placeholder` snippet on `<Region>`. Don't `await` it yourself in a boundary — the boundary un-suspends before the paint (HTML swap + stylesheet load) finishes. (`ogygiaFallback` is server islands only; `placeholder` is held regions.) How the promise waits depends on where it renders: in an app with Svelte's **async mode** it is **awaited in the server render** (a Kit page arrives with the region in it, Kit seeds a remote query's result, hydration awaits the same value; a later value — a refresh — morphs in); on the **server router**'s streamed document it becomes a **late region** (the placeholder flushes with the document, the resolved HTML streams down the same response); otherwise the server renders the placeholder and the browser resolves it after hydration. Islands inside a region's HTML always wake on the runtime, on csr=true pages too (Kit never walks that HTML).
- **CSS travels with the region**: the page never imported the component, so its scoped stylesheet rides the response and is hoisted to `<head>`; the runtime never paints unstyled. Kit's `inlineStyleThreshold` governs this channel too: a region sheet under it ships as `<style data-ogygia-region-css="href">` (no render-blocking request) and is hoisted/deduped by that href like a link; unset (Kit's default) = links as always.
- **Live**: `query.live` `yield region(…)` per tick → HTML rides the SSE channel. Raw regions **morph** in place (focus/typed text survive); interactive ones **keep alive** (props pushed into the mounted island, local state intact). One slot = latest tick; collect into an array yourself for feeds.
- **Single-flight mutation**: a `command` returning a region repaints the mounted `<Region>` at that address from the command's own response — one round trip mutates and repaints.
- **A region rendered outside its page sees its page.** A hole, or a region a remote `query` / `command` renders, reads the calling page's `page.url` / `route` / `params` / `page.data` (the same-origin Referer's page; its server-load data looked up through Kit's data request, with the visitor's cookies, now; only when the region's tree reads `page.data`, once per request). Universal-load keys don't exist there (dev names them); `locals` a load sets aren't part of the page.
- **A lake that can refresh** = `<Region of={headerRegion()} />` + `query(async () => region(Header, {}))` + a `command` that changes server state and `await headerRegion().refresh()`. It morphs in place: islands keep state and see the new page data; a hole refetches only if its address (call + the page data its tree reads) changed, its old answer on screen meanwhile. Put the region's remote in its own module (the header tree importing it is a cycle); on a csr=true page `await invalidateAll()` before the refresh (Kit owns `page.data`).
- `preload(regionValue)` from `'ogygia'` warms a hole's HTML ahead of its schedule.
- `document(regionValue)` from `'ogygia/server'` renders a held region into a complete `Response` — routeless documents (the profiler UI is built on it).

## Timing and nesting

- `interaction` on an island: zero JS until first pointer/key/focus **inside** the region. The waking click is captured and replayed; typing survives; hover prefetches the chunk. Caveat: the replayed event is not a trusted gesture — `window.open`/clipboard/fullscreen will be blocked; detect with `hydratedBy() === 'interaction'` and render e.g. a real `<a target="_blank">`.
- `interaction` on a server island = an **on-demand hole**: zero bytes until the visitor shows intent inside it — the first hover (`pointerover`, which bubbles through the boxless `display:contents` wrapper from a child), focus, touch, or key — then ONE fetch, **morphed** in so what the visitor already opened in the static fallback stays open (no click capture/replay — the fallback handles the gesture natively). Hover is the trigger, so the HTML is usually there before the visitor reaches a submenu. To have it there BEFORE the first hover, add `prefetch: 'idle'` (or `load` / `visible` / a media query — deferred-only, never `interaction`): the HTML is warmed into the frame store at that schedule and the hover swaps from it with no request. The shape for a nav menu: fallback = the menu's L1/L2 (today's SSR HTML, byte-identical), hole = the same menu with L3/L4 rendered on the server — no L4 in the initial HTML, no menu JS, no feed download in the browser.
- Nesting — one rule, **closest marked parent decides**: island-in-island shares the parent's JS (one tree, child's schedule ignored, dev warns); lake-in-island stays static; island-in-lake wakes on its own; server-island-in-island renders inline (`deferred` ignored); an island inside a server island's `ogygiaFallback` is a full region that wakes on its own (the fallback belongs to the page, and a `keepFallback()`-kept fallback stays interactive).
- **An island hydrates against its own server markup.** The element keeps the HTML it connected with; if another script edited the island while it slept (a design-system runtime stripping whitespace, an A/B tool, a translator) and Svelte's walk mismatches on wake, the runtime puts the server markup back and hydrates that (`data-og-healed`, dev warning) instead of re-rendering client-side; only a second failure falls back to Svelte's recovery (`data-og-recovered`). Foreign scripts should still leave `<ogygia-region>` subtrees alone — whatever they added is gone after a heal.
- **A lake on a csr=true (Kit-hydrated) page is adopted, not hydrated.** Kit's pass keeps the lake's SSR element as opaque DOM (its component ships no client JS — not even in Kit's bundle), and everything authored INSIDE the lake stays in ogygia's world: islands and server islands there emit real regions and wake on the runtime. This is how a site header (static markup + `render: 'deferred'` personal holes + a `wake: 'interaction'` search) stays zero-JS-for-anonymous on csr=true pages too: mark the header import `with { wake: 'none' }` in the layout. Caveat: a lake first mounted during a Kit client-side navigation has no server HTML and renders empty (dev warns) — keep chrome lakes in a layout that persists, or serve the route csr=false. A hole rendered OUTSIDE a lake on a csr=true page is Kit-hydrated around; if Kit gives up hydrating the document (`Failed to hydrate`: a component threw) and mounts it fresh, the hole is rendered again with no address — the runtime restores it from the document's holes record (by identity, `data-og-hole`), so it still fetches; a hole rendered only in the browser has no record and keeps its fallback.
- Dedupe: same component + same strategy/options = ONE wrapper module and ONE client chunk, however many instances (each instance still gets its own region + props payload).
- A hole's timing is `fetch`, never `wake`: `with { render: 'deferred', fetch: 'visible' }`. A `wake` on a `render: 'deferred'` import fails the build (`hole_wake_removed`, naming the `fetch` to write); a `fetch` without `render: 'deferred'` fails too.

## csr=false lifecycle rules

- The page/layout `<script>` **never runs in the browser**. Top-level `onMount`, `$effect`, listeners = dead code. Any "run this on the client" need is an island (usually a boot island).
- Inline `<script>` tags in markup run **once on first full load, never on SPA navigations** (body swaps don't execute scripts — standard browser behavior). Per-navigation code = an island (`wake: 'load'` islands remount and re-run per nav; add `keep` to persist instead).
- Pre-paint code = `script(fn, ...args)` from `'ogygia'` — fn is inlined via `toString`, must be self-contained (browser globals only; pass closed-over values as args, JSON-serialized). For attributes or data, one object: `script({ run, args, type: 'module', async, nonce, id, 'data-*' })` (a module never holds first paint — pre-paint code stays classic; a module that needs modules declares `imports: { name: url }` and reads them from `run`'s first param — never `import()` inside `run`, the bundler rewrites it), or exactly one of `json` / `ld` / `importmap` / `speculation` instead of `run`. `preference()` is the built-in persisted theme/tabs primitive.
- **Lifecycle DOM events** (router on): `document` fires `og:before-swap` / `og:after-swap` around each body swap and `og:page-load` after every page view **including the initial load** (Astro parity — the inline-script substitute for analytics/per-view code). Regions also dispatch `ogygia:server` / `ogygia:live` / `ogygia:hydrated` as they progress.

## SPA router facts

- **On by default, app-wide, no component to render.** Config lives only in the plugin: `ogygia({ router: false })` opts out (tree-shakes it); `{ router: { viewTransitions: false } }` keeps SPA nav without VT; `{ router: { forms: false } }` disables form-field continuity; `{ router: { serverDelta: true } }` (opt-in) sends `x-ogygia-known` so the server skips re-rendering islands the client already has live. Per-page VT opt-out: `<meta name="ogygia-router" content="plain">` in that page's head.
- Kit's `data-sveltekit-preload-*` attributes work unchanged.
- **Single-flight navigation** is automatic: incoming page's `deferred` load-holes are prescanned and batched into one request, streamed back out of order.
- `data-ogygia-keep="name"` on a subtree relocates its DOM (island state, scroll, playing media) across navigations. `with { keep: 'name' }` does it per island (needs the router; props are pushed fresh, `$state` survives).
- `invalidateAll()` is a **soft seed refresh**, not a navigation: no body swap, no VT, no island remount, no nav hooks. After a mutation, update queries with `.refresh()`, or `submit().updates(query)` **paired with** server `requested(query).refreshAll()` — `updates` alone sends keys but does not populate the response.
- MPA mode (`router: false`) auto-injects native Speculation Rules (prerenders likely next pages); control with `data-ogygia-speculate="off"` / `"on"`. With the router on, rules are deliberately not emitted (a body-swap router can't consume speculation caches) — prefetch + module warming covers it.
- **PPR**: `export const prerender = true` + `render: 'deferred'` holes = static CDN shell, per-visitor holes. Prerendered capabilities are signed effectively-forever; set `OGYGIA_SECRET`. `sessionCookie` can't bind prerendered holes — personalize inside the island.

## The server router (`@ogygia/router`) — routes as values

Programmatic routing for dashboards, CMS catchalls, federation. Not a Kit replacement — mount it inside Kit (a catchall `+server.ts`, or `app.handle` in hooks) or any fetch host. Install `@ogygia/router` and list `router()` (from `'@ogygia/router/vite'`) so its pages' component CSS links.

```ts
import { routes, page, layout, load, action, GET, POST, redirect, error, fail } from '@ogygia/router';

const admin = layout('admin', AdminShell, { load: loadUser, error: AdminError });
const app = routes({
  '/':              page(Home),
  '/docs/[slug]':   page(DocPage, { params: slugSchema, load: (c) => …, entries: () => [{ slug: 'a' }] }),
  '/api/todo/[id]': { GET: GET(get_todo), POST: POST(todoSchema, add_todo) },   // c.input = validated body
  ...admin({ '/admin': page(AdminHome) }),
}, { error: RootError });

export type App = typeof app.$infer;   // TYPE-ONLY — reading $infer at runtime throws
```

- Patterns are Kit grammar (`[slug]`, `[...rest]`, `[[optional]]`). `app.fetch(request)` returns `null` on no-match (fall through to Kit); `app.href('/docs/[slug]', { slug })` is the typed URL builder; `app.entries()` feeds prerender.
- `page(component, server?)`: `params` schema fail → 404, `search` → 400; `load` is **memoized per request** (Kit's `parent()` generalized — share one `load()` def across pages/layouts, it runs once); `actions` are Kit-shaped; `fallback` snippet = deferred-page loading slot.
- Layouts wrap sub-tables (spread them in); an `error` boundary renders INSIDE the surviving chrome at the shallowest failing layer; duplicate layout names are a build error. `redirect`/`error` throw; `fail(status, data)` is **returned** (form re-render + status).
- `$infer`: pages → `{ data, form, params, search }` (data = merged root→layout→page); layouts (`App['(name)']`) → `{ data, children }`; endpoints → lowercase verbs `{ get: { out, in }, … }`.
- The page slot can be: a component · a `Readable` of one (`hero.pick({...})`, or core's `readable((event) => …)`, read after the loads and awaited) · a `PageHtmlView` (`{ __oghtml, html, css?, title?, head?, status? }` — `status >= 400` becomes the response status, no 200-wrapped errors). Scoped `<style>` on router page components reaches the document.
- **Streamed pages**: `page(async function* (c, data) { yield fast; yield await slow; })` — the first yield flushes immediately with status/title/headers; later yields ride the SAME response as `<template>` chunks an inline boot script swaps in during parse. Yield regions or HTML strings. Non-GET runs to completion (final yield only). Streamed responses set `cache-control: no-transform`.
- **Late regions** compose with it: any load can hand a PROMISE of a `region()` to `<Region of={p} >` + `placeholder` — each hole flushes its placeholder and streams its resolution in completion order, failures isolated per hole.
- **`when(gate, entry)`** — flag-gate ANY table entry (page, endpoint, `mount()`): OFF = the route DOES NOT EXIST for that request (404/error page under an owned `base`, fall-through to the rest of the app without). The gate is a `Readable<boolean>` or a `(c) => boolean | Promise<boolean>`, awaited and read only when the route matches — a boolean flag slots in directly (`'/checkout-v2': when(checkoutV2, page(NewCheckout))`, `'/api/export': when(exportsFlag, { GET })`, `'/cms/[...]': when(cmsRollout, mount(cms))`). Type-transparent to `$infer`. `c.visitor` is core's `visitor(c)` (set by `ogygia.handle({ visitor })`), never a router option.
- **Typed client**: `import { api, ApiError } from '@ogygia/router/api'` (browser-safe) — `const c = api<App>(base); await c.get('/api/todo/[id]', { params: { id } })`. `params` required exactly when the pattern has them; `body` typed by the endpoint schema; non-2xx throws `ApiError { status, body }`.

## Federation v2 — fragments across deploys (EXPERIMENTAL)

One team's app renders inside another team's page, server-side, with security + identity handled. Every federating app installs `@ogygia/federation` (+ `@ogygia/router`) and lists `federation()` from `'@ogygia/federation/vite'`. ONE `federate()` per app, in hooks.server.ts (or a `.server.ts` it imports) — NO route files. It returns typed peer handles keyed by name.

```ts
// MFE (the cms app): serve its table as fragments + a widget catalog
import { federate, mount } from '@ogygia/federation';
export const { dash } = federate({
  name: 'cms', key: env.CMS_SIGNING_KEY, base: '/cms', expose: cms_router,
  peers: { shell: { origin: SHELL, key: env.SHELL_PUBLIC_KEY }, dash: { origin: DASH, key: env.DASH_PUBLIC_KEY } },
  widgets: { kpis: { props: ['org'], make: (props, { user }) => region(Kpis, { org: props.org, viewer: user }) } }
});
// Shell: peers + one table entry to mount the whole cms app
export const { cms, dash } = federate({
  name: 'shell', key: env.SHELL_SIGNING_KEY,
  peers: { cms: { origin: CMS, key: env.CMS_PUBLIC_KEY, timeout: 800, cache: { ttl: 30_000 }, vary: [hero] }, dash: { origin: DASH, key: env.DASH_PUBLIC_KEY } }
});
'/cms/[...rest]': mount(cms),                              // whole app under shell chrome
<Region of={dash.widget('kpis', { org })} />              // a remote WIDGET as a region
```

- **The `peers` map is SYMMETRIC + bidirectional**: `peers.X.key` (X's PUBLIC key(s), a list = rotation) verifies inbound calls + thaw notices FROM X; the top-level `key` (this app's PRIVATE key) signs outbound. That is the whole trust config. `open: true` = an intentionally-unauthenticated endpoint (mTLS/mesh); exposing with no peer keys warns loudly (fail-closed). Keys: `mintKeys(name)` from `'@ogygia/federation/tools'` (Node) → `{ signingKey, publicKey, env }`, `env` the `<NAME>_SIGNING_KEY`/`<NAME>_PUBLIC_KEY` lines; read them via `$env/dynamic/private` (NOT `process.env` — Vite may not expose it to server modules).
- **A remote fragment IS a region** — `peer.page(path, dials?)` (a remote ROUTE) and `peer.widget(name, props?, dials?)` (a remote WIDGET) return `Promise<RegionValue>`, rendered `<Region of={…} />`. `render: 'static'` (default) bakes the fragment HTML into THIS render (one buffered signed hop) + adopts its postrender source-tags; `render: 'deferred'` is a hole the browser fetches from the SHELL's OWN signed endpoint (`/og/frag?…`) — the shell derives the visitor's claims server-side at hole time, so the browser chooses nothing (no open-proxy risk, no allowlist). A peer handle is a SERVER value → build the region in a load and render `data.x`. A router load passes it in-process; a Kit `+page.server.ts` load crosses it over the wire (the baseline `transport = { ...ogygia.transport }` hook already handles regions). GOTCHA (internal): a bake-static inline region MUST carry the html on the TOP-LEVEL `html` field (not just `props.html`) or `encode_region` throws "not awaited" — fixed in `federation/peer.ts` bake_static.
- **`mount(peer)`** (from `@ogygia/federation`) = whole remote app under shell chrome; status/redirects/form-actions translate, a mounted 4xx/5xx renders the MFE's error body WITH the real status. Canary: `mount(v2.pick({ off: cmsV1, on: cmsV2 }))` (any `Readable<Peer>`, awaited). Rollout: `when(cmsRollout, mount(cms))`. Stream: `mount(cms, { stream: true | { fallback } })` (GET only). `mount.kit(peer)` from a plain Kit catchall (`export const load = mount.kit(cms).load`).
- **Cross-app THAW (the headline)**: every `postrender.invalidate()` on one app notifies its peers, which drop the stored pages + cached documents that baked its fragments, and forward up the chain; a new deploy broadcasts a thaw-all on boot (`deploy: 'auto'` default, `'manual'` off). So a publish/deploy on the cms team thaws the shell pages that embedded cms fragments — no config. Provenance rides the wire (`sources` + `build`); the consumer files its stored page under peer-prefixed tags (`a:<peer>`/`p:<peer>:<path>`/`r:<peer>:<tag>`) so a thaw matches exactly. Pairs with [postrender](#postrender-kits-prerender-at-request-time).
- **Signing**: Ed25519, every hop; covers method+path+body+claims+audience(target host)+nonce, ±120s window, replay-rejected. Visitor identity rides INSIDE the signature (on-behalf-of), never transits the browser: the hop carries core's visitor, the browser id (`vid`) and the values of the varies the peer declares (`federate({ vary })` on the peer, `peers.X.vary` on the shell — A HOP IS A CARRIER; the peer's owners recompute them from the claims). On the peer the claims ARE the visitor: `c.visitor` / `visitor(event)` (a widget: `info.user`). The fragment answers its `reads`; the shell notes them (carried value → keyed, else per-visitor; dev warns `federation_read_undeclared`). The peer-doc cache is the app's vary store (`cache: { ttl }`). `__catalog` (`/og/fragment/__catalog`) is the UNSIGNED manifest (widgets + declared `vary`); `probePeer(origin)` from `'@ogygia/federation/tools'` fetches it (and says whether the page endpoint is signed), `widgetStubs(catalog, origin)` makes the typed stubs: commit them, and compare a fresh copy in CI to fail on drift.
- Tracing: W3C `traceparent` continuity + per-team `Server-Timing` on every hop. CORS: a foreign island's chunk is a cross-origin `import()` — the MFE's `/_app/immutable/*` MUST send `Access-Control-Allow-Origin` (CDN/proxy; adapter-node does not).
- **`page` does not cross.** On the MFE server `$app/state` is the MFE's page; in the browser a mounted island hydrates inside the SHELL's document and the same read (`$app/state` and `$app/stores`) is the shell's page — same URL, but the shell's `route`/`params`/`page.data` (the MFE's seed stops at the fragment boundary). SSR paints the MFE value, hydrate repaints the shell's. Dev warns once per island (`[ogygia] page.data was read inside a mounted MFE island (<entry>, from <origin>)`). Pass the value as a prop, or read it with a remote function. The shell owns the chrome; the MFE's own layouts still render INSIDE the slot — keep them section chrome, or expose a table placed outside the site-header wrap.

## Flags & experiments (server-decided, zero client JS)

`defineFlags()` from `'@ogygia/flags'` makes an INSTANCE; list `flags()` from `'@ogygia/flags/vite'` and the instance's `owner` in `ogygia.handle({ vary: { owners: [flags.owner] } })` (unlisted → `flags_not_wired`). Kill switches, rollouts, experiments, personalization and CMS tests are all MEMBERS of it, decided on the server; the browser gets plain values. Never import it in browser code (`flags_imported_in_browser`). Docs: `/docs/flags/overview`.

- **Instance**: `defineFlags({ id: 'main', adapters: [overrides({ secret }), stored({ secret }), …], traits?, holdout?, budget?, header? })`. `id` is `[a-z0-9-]`; every read is the vary `flag@main:<name>`.
- **Declare** (top level of a server module): `flags.flag('x')` (off unless something answers: a kill switch) · `flags.flag('x', 10)` (rollout, 10% of browsers) · `flags.flag('x', (c) => boolean | undefined)` (target) · `flags.flag('x', { control: 80, bold: 20 }, { rule?, value?, fallback?, sticky? })` (variants, first is control) · `flags.experiment('hero', { variants, traffic?, eligible?, schedule?, metrics?, holdout? })` · `flags.layer('home').experiment('hero', { variants, lanes: [0, 40] })` (mutually exclusive lanes) · `flags.namespace('@x/checkout')` (a `Declarer` a package's factory declares on) · `flags.assignment({ name: 'cms:<id>', variants: [{ id, weight }] })` per request, from CMS data.
- **Read** with ONE call: `const { hero: v } = await flags.read(event, { hero, cta: checkout.withValue })` in a load, a server island, a remote function or `requestEvent()` in an async component. Takes a Kit `RequestEvent` or the router's `c`. Never rejects; a member decides once per request chain. `flags.decisions()` returns each `Decision` (`by`, adapter, `reason`), `flags.explain()` adds the trail (dev or `allow` only). Never read in prerendered code (`flags_read_while_prerendering`).
- **Members are `Readable`s**: `hero.pick({ control: A, bold: B })` is a router `page()` slot or a `mount()` peer; a boolean flag is a `when()` gate as it is. `hero.force('bold')` for `qaLink` and tests.
- **Decision order**: override (`?og-exp=hero:bold`, the `og-exp` cookie, a QA link) → carried (federation hop) → schedule → adapters in listed order (`stored()` answers sticky arms from the signed `og-a` cookie) → floor (holdout → layer → eligibility → rule/target → traffic → split). Hashing is on core's `og-vid` (`identity: 'user'` hashes `sub`); no id → control, `by: 'no-identity'`.
- **Caching**: a read is a KEYED vary (`flag@main:hero` = `bold`): the page store keeps one copy per variant. A PURE flag (no rule/target/eligible, browser identity, no adapter whose `handles` covers it) is decided at the edge from `og-vary` with `decidePure` (`@ogygia/flags/pure`). Give remote adapters a `handles` list or prefix, or every flag is impure. A forced read is per-visitor. Evict a flipped flag with `store.evict({ varies: [flag.vary] })` or an adapter's `changes` stream.
- **Adapters**: `defineAdapter({ name, decide | context | record | track | catalog | changes })`. Remote `decide` calls are batched per tick and bounded by the instance `budget` (400 ms); `local: true` never waits. Vendors: `openfeature(client, { handles })` from `'@ogygia/flags/openfeature'`, `ofrep({ url, handles })` from `'@ogygia/flags/ofrep'`. Traits come from `context` adapters or `from: { header }`/`{ cookie }`.
- **Exposures**: counted at the VIEW (core's views), one per member per view, sent to every `track` adapter; prefetches flagged, crawlers and cancelled bodies not counted, edge hits from CDN logs. Conversions: `flags.track(event, 'signup', { assignments: [hero] })`.
- **Federation**: declare the member in both apps (same instance id and name), add `carried()` to the peer's adapters, and list it in `federate({ vary: [hero] })` on the peer and `peers.cms.vary` on the shell.
- **Testing**: `testRequest(flags, { browser, visitor, traits, qa, answers })` from `'@ogygia/flags/testing'` runs through core's own handle (`.varies()`, `.decisions()`, `.answer()`, `.headers()`, `.end()` → exposures); `checkCatalogs(flags)` and `checkSplit(flags, snapshot)` in CI; `adapterContract(adapter, cases)` for a custom adapter. `flagInventory()` from `'@ogygia/flags/inventory'` lists which modules read which members.

## Content

Package `@ogygia/content`, plugin `content({ markdown, presets })` from `'@ogygia/content/vite'`. **The server/wire split is the whole architecture.** The corpus (compiled markdown, possibly MB) lives in server modules; only tickets and plain data cross.

- Define collections in **`.server.ts`** (or `.remote.ts` / `src/lib/server/`): `content({ loader: import.meta.og.loader.markdown('../content/docs'), schema, filter })`. Defining one elsewhere = build warning (a client import would drag the corpus into the bundle).
- **Loaders** (macros, literal dir/glob/spec only): `.markdown('./docs')` (all .svx/.md, `meta.headings` free), `.folder('./docs')` (`+doc.svx` pages, `+meta.json` section labels, `NN-` ordering — what docs sites use), `.json('./data')`, `.git('owner/repo@ref:path')` (shallow checkout at build, cached). Lazy by default — each file is its own chunk, loaded on `get(id)`. Optional `{ preset: 'name' }` compiles the whole collection through a `content({ presets })` markdown variant (per-file module variants — same file in two collections with two presets works).
- **Reads**: `get(id)` (server-only) → `{ id, data, meta, body, rel, backlinks }`; returns `null` for unknown/filtered (404 in `load` with `error()`). `refs()` = shallow catalog. `body` is a held region → `<Region of={e.body} />` in the same SSR pass, islands inside wake. **To cross the wire, `await e.body`** — baking is the ONLY body representation that crosses (returning a raw body from a server load/remote is a caught error).
- **Wire**: `withRemotes(collection).list({ map })` / `.live.list` in a `.remote.ts`. Custom sources are just `{ refs, get }` (+ async-generator `live()` yielding change signals — anything = full re-read, `string[]` = incremental); `defineSource`/`toRawSource`/`mapRaw` build them.
- **site()** (in `.server.ts`, `outline` is the only required key) arranges collections into a navigable site: `nav/meta/page/search/switcher/emit.*/check/entries/load`. `remotes(site, { base })` from `'@ogygia/content/server'` mints the wire (`nav`, `meta`, `page`, `search`) — prerendered by default, `modes: { page: 'query' }` for per-request/preview (pairs with `site({ context })`). Route wiring: `export const entries = docs.entries; export const load = docs.load;` (`docs.load` = 404 guard + `redirect_from` 308s + dev checks — the piece people forget). Shell: `<DocsShell meta={await meta()}>` from `'@ogygia/content/docs-shell'` + theme.css/shell.css; `<Doc {view} />` renders a page view. `checks: [links()]` fails the build on broken in-prose links.
- **Blocks** (CMS/builder trees): registry maps `type` → component; `import.meta.og.regions('./blocks/*.svelte')` globs one `region: 'raw'` import per file, keyed by basename (spread manual `wake:` imports over the top for interactive blocks). `blocks(source, registry)` is a content source; page JSON tree → `entry.body`. **Call `get()` in a universal `+page.ts` load, NOT `+page.server.ts`** — a server load's data is serialized and a body is a same-pass live render (ogygia errors with exactly this). `blocks.resolve(tree, registry)` for a tree you already hold (server-side only — signing key). A 1000-block registry costs a page only the chunks/sheets of blocks it names.
- **Markdown authoring dialect** (zero imports in content; components auto-injected): `::: tip|warning|…` admonitions, `::: code-group` / `::: tabs` (same-label groups sync via localStorage), fence meta (`title=`, `{2-4}` line highlights, `/word/` highlights, `showLineNumbers`, `// [!hl]` / `[!add]` / `[!del]` / `[!focus]` / `[!err]` comment annotations; Shiki's `// [!code ++]` only with `shiki_notation()` from `mdsvex/highlight` in `highlight.annotations`), `+++`/`---` diff markers (opt-in meta parsers `diff_markers()` / `inline_markers()` from `'@ogygia/content/markdown'`, listed in `code.meta` after `infostring()`). Marked island imports work inside `.svx` — live demos in prose.
- `markdown.highlight` takes mdsvex 1.x's highlight options in camelCase (`languages`, `defaultLanguage`, `onUnknownLanguage`, `lineNumbers`, `annotations`, `render`, `parseMeta`, `twoslash`). Every markdown key is camelCase: a snake_case key (`line_numbers`) or any unknown one fails the build with `content_markdown_option_unknown`.
- Inline snippets in components: `import.meta.og.code(src, lang, meta?)` (one highlighted block through the app's own fence pipeline) and `import.meta.og.md(text)` (whole markdown passage, static only) — both return regions, build-rendered, cached.
- **Images** (`@ogygia/image`, plugin `image({ presets })` from `@ogygia/image/vite` beside `ogygia()`; types `@ogygia/image/types`): `const hero = import.meta.og.image('./hero.jpg', { quality?, placeholder?, ops?, warm?, dark?, art? })` (literal args; `.glob('./g/*.jpg')` for many; file must be under `src/`, not `src/lib/server/` or a test file) → a SOURCE descriptor (id, src, size, placeholder; nothing encoded at build). Render with `<Img of={hero} alt="…" preset? layout? width? height? aspect? position? sizes? priority? morph? />` from `@ogygia/image`; presets live in `image({ presets: { thumb: { width: 400, aspect: '1/1' }, cover: { layout: 'fullWidth', aspect: '16/9', priority: true } } })`, own props say over them, `prose` is the markdown body preset; `image({ markdown: { animated: 'motion' } })` gives a moving markdown image (GIF/animated WebP) that preset instead (its width + `sizes` → narrow files; undeclared name = `image_option_invalid`); a component picks by `of.animated` itself. Layouts: `constrained` (default), `fullWidth`, `fixed`; `aspect` or `width`+`height` crop the FILES. On a live server and in dev each file is a signed recipe URL (`/__ogygia__/i/…`) the image endpoint (its server realm, in ogygia's handle) makes on first request; tampered = 403 `x-ogygia-deny: sig`. A PRERENDERED page's files are made by the build as static `_app/immutable/og/<id>-<w>x<h>….<ext>` files, named by the recipe alone (no signature: the same URLs every build with no OGYGIA_SECRET; every adapter serves them as files; a `getImage()` CSS background too; adapter-static needs no server; ogygia writes no header file: node/cloudflare/vercel/netlify adapters send `_app/immutable/` immutable, with adapter-static give the host that rule, e.g. `static/_headers`). While prerendering the URL starts with the build's mark `//<random>.ogygia.invalid` (Kit 404s a missing `_app/` path before hooks, so the crawler must not follow it) and the build strips it from every prerendered file: use the URL as given, or absolute with `new URL(src, page.url)` (og:image, RSS: set `kit.prerender.origin` to the site's origin, Kit's default fails the build); escaped/encoded = `image_mark_left`. File names start with the source id = hash of its bytes; a file asked with an edited original is 404 `image_source_changed`, never new pixels under an old name. RSS body: `(await post.body).html`, make its src/srcset absolute against the request URL. A SERVER-rendered page's first visitor waits for its files: `warm: 'cover'` (or a list) on the macro makes that preset's files at build in the same folder, which `<Img preset="cover">` names directly (unknown name = build error). sharp is a PEER: the app lists it in `dependencies` (`pnpm add @ogygia/image sharp`); `image({ encoder })` takes `sharp()` (the default), `cloudflare({ links?, binding? })` or `vercel({ sizes?, qualities? })` from `@ogygia/image/vite`, or a list in order of priority (the first that can make a file makes it; one platform, at most one endpoint maker, `sharp()` only last, else `image_option_invalid`); missing = build/dev error `image_sharp_missing`, and a server build with sharp only in devDependencies fails too (adapter-node bundles it, and bundled sharp cannot find its binary: every image 500). Runtimes without sharp (edge) answer 500 `image_no_encoder`: prerender or warm there. On Cloudflare Workers use `encoder: cloudflare()`: live files are `/cdn-cgi/image/<options>/<original>` links (zone transformations on; not served by `wrangler dev`), or with `links: false` made by the Worker's Images binding (wrangler `"images": { "binding": "IMAGES" }`, missing = 500 `image_binding_missing`) and kept in `caches.default`; prerendered files are still the build's (sharp in devDependencies is enough); a crop/op Cloudflare cannot make (`entropy`, a non-quarter rotate, normalize, negate, gamma, tint, modulate hue/lightness, an AVIF source; a link also no PNG from another format) fails the render `image_encoder_cannot`, in dev too; `cloudflare()` on another adapter (adapter-auto too) fails the build. Platform links are unsigned: anyone may ask other sizes, each billed (`links: false` or `sharp()` for a signed door). On Vercel: `export const VERCEL = vercel({ sizes })` in an `image.config.ts`, `adapter({ images: VERCEL.images })` in svelte.config.js, `encoder: [VERCEL, sharp()]` in vite.config; live files are `/_vercel/image?url=…&w=…&q=…` links (widths snapped up to `sizes`; AVIF/WebP picked from `Accept`); Vercel only resizes (no crop/aspect, position, ops, named PNG/JPEG, GIF/TIFF/animated source), so those fall to `sharp()` listed after it, or with `vercel()` alone fail `image_encoder_cannot`; the build fails `image_vercel_config` when `.vercel/output/config.json` images lacks a width/quality/format/assets host it names, or opens more (no `qualities`, `localPatterns` unset or wider than `/_app/immutable/assets/`), or the adapter is not adapter-vercel; `qualities` default `[60, 80]`, a plugin/preset `quality` not listed = `image_option_invalid`; `runtime: 'edge'` cannot build an ogygia server (Node `crypto`/`fs`). `priority` on the LCP image only (eager + fetchpriority + head preload). `morph` on two images of one source = a view-transition glide on SPA nav (one per source per page). AVIF+WebP `<picture>`, tiny blur placeholder, zero client JS, no inline handlers (only `class/id/style/title/crossorigin/referrerpolicy/draggable` pass through). `getImage(of, { preset, … })` = the same, for a CSS background. TWINS (other candidate sets by media, `<source media>` rows before the formats, first match wins; each row has its own width/height so no layout shift): a moving source (GIF/animated WebP) gets a first-frame still at `(prefers-reduced-motion: reduce)` automatically (recipe head `-s`; Cloudflare `anim=false`; Vercel cannot: with `vercel()` alone no still, build warns `image_still_left_out`); a dark file via the macro `{ dark: './x-dark.png' }` (same shape or `image_option_invalid`) shows at `(prefers-color-scheme: dark)`; an app with a theme switch sets `image({ theme: { dark: ':root[data-theme="dark"]', light: ':root[data-theme="light"]' } })` and a dark-twinned image then renders two `<picture data-og-theme>` and a static CSS asset shows one (hidden one is lazy, never fetched; `id` on the light `<img>`); art direction = preset `art: [{ media: '(max-width: 600px)', aspect: '4/5', position? , width? }]`, `<Img art={[{ media, of: other }]}>` (replaces the preset's), `getImage(of, { art })`, or macro `{ art: { '(max-width: 600px)': './x-tall.jpg' } }`; `media` must be a condition in parentheses, no comma; order: still, art (a crop of a dark-twinned source first as dark at `<media> and (prefers-color-scheme: dark)`), dark, formats; `priority` writes one preload per set with its media; `warm` warms twins. With `content({ markdown })`: local `![alt](./x.jpg)` becomes `<Img>` automatically (`false` to opt out), and a frontmatter value starting `./` or `../` naming an image becomes a descriptor (schema: `v.custom<ImageDescriptor>(isImage)`, or `z.custom<ImageDescriptor>(isImage)`). Missing file = build error; raw HTML `<img src="./x">` in markdown = build error; REMOTE images: `image({ remote: { hosts: ['images.example.com', '*.cdn.example.com', 'http://127.0.0.1:4100'], maxBytes?, timeout?, maxAge? } })` (`*.` = every name below, one label or more; https only unless the entry says `http://`; port named when not default; no path/range), then `import.meta.og.image('https://images.example.com/a.jpg', { …same options })` is fetched at build into `node_modules/.ogygia/image/remote/` (etag/last-modified, revalidated each build, 304 keeps it; offline with a copy = warning `image_remote_stale`, without = `image_remote_failed`; redirects max 3, each hop host-checked) and is a normal file source after (id = bytes, warm, placeholder, prerendered files); an unlisted URL = `image_remote_host` (names the entry to add); markdown body images and frontmatter URLs on a listed host become descriptors, unlisted stay plain; `.glob` is local only; `og.md(text)` can't use local images. A URL known only AT REQUEST (a CMS entry's cover): `remoteImage(url, { width, height, alt?, version? })` from `@ogygia/image` in a server load → a descriptor (`id` 'r…' = hash of URL + version, `from: 'remote'`, no placeholder, format by extension; bad input = `image_remote_invalid`); the endpoint fetches the URL on the first ask (its tail `.remote/<b64url URL>` is signed, so no other URL can be asked) under `hosts`/`maxBytes`/`timeout`, one fetch per URL, and answers `public, max-age=<left in the maxAge window>, stale-while-revalidate=<maxAge>`, NEVER immutable (pass `version` when the CMS revises a URL's bytes); 404 unlisted host (even one signed under an older list) / redirect off-list / `*.` host on a private IP, 413 too big, 504 timeout, 502 bad upstream, all `no-store` + `image_remote_refused`; SSRF rule: a host an entry names itself is trusted anywhere, one taken only by `*.` must resolve to public addresses only (checked on the connected address); prerendered = the build fetches it and names the files by the bytes; `cloudflare()` links = `/cdn-cgi/image/…/https://host/…` (zone must allow the origin); `vercel()` links need `remotePatterns` in the adapter's `images` (the build's `image_vercel_config` prints them). SHARE CARDS (og:image per page, no route, no entries list): `export const ShareCard = import.meta.og.image.card('./Card.svelte', { width: 1200, height: 630, fonts: ['./serif.woff', '@fontsource/x/files/x-latin-500-normal.woff'] })` (literal args; fonts `.woff`/`.ttf`/`.otf`, relative or a package's file, at least one, family/weight/style read from the file, the CSS names the family; WOFF2/missing = `image_card_font`; the app installs `satori satori-html @resvg/resvg-js` in `dependencies`, else `image_card_engine_missing`) → `(props) => ImageDescriptor`: call it on the SERVER (a load, or a csr=false component's render; in the browser = `image_no_server`, so a csr=true page passes the descriptor from its load); props = one JSON object, at most 2048 chars in the URL (`image_card_props`); `share.src` is its own-size PNG (`new URL(share.src, page.url).href` for og:image); `<Img of={share}>`/`getImage()` take it too. The component renders on the server with its and its children's scoped CSS (compiled under `?og-card` with injected CSS), drawn by satori's flexbox subset (an element with >1 child needs `display: flex`; refused CSS = `image_card_css` naming the property). id `c…` = hash(digest of every module and font it imports + engine versions, size, props): an edit names new files. Prerendered = the build draws it into `_app/immutable/og/c…-1200x630.png`; live Node (a Vercel function too: the card's chunk names satori's harfbuzz wasm so the function's file tracing keeps it; with `vercel()` alone a card that names an image = `image_card_source`: list `sharp()`, which fits a card's images) = the endpoint draws it on first ask (tail `.card/<card>/<b64url props>` is signed: forged props 403), kept forever; edge/Workers = no engine: the endpoint serves the build's file when a prerendered page named the same card+props, else 404 + `image_no_encoder` (what: card), so prerender pages that show cards; never a CDN link. Dev rule: an `og:image`/`twitter:image` naming AVIF/WebP says `image_share_format` (give a share image `formats: ['jpeg']`, or use a card's PNG). Macro paths are relative to the file (no `$lib` alias). Collections with images live in `*.server.ts` and load in `+page.server.ts` (`return { ...post.data, body: await post.body }`, render `<Region of={data.body}/>`): never a universal `+page.ts` (server-only warning + corpus shipped to the browser); descriptors are plain data and cross. A JSON collection keeps image names as strings: in the `.server.ts`, `const covers = import.meta.og.image.glob('../content/work/*.{png,jpg}')` once, then in the server load `cover: covers['../content/work/' + entry.data.cover]`; a path relative to the entry's own folder (`"./image.png"`, Astro `image()` in JSON): id = the entry's folder, key = `'..' + decodeURIComponent(new URL(rel, 'file:///content/talks/' + id + '/').pathname)`. Every raster under `src/` is published (public URL), used or not.

## Macros (`import.meta.og.*`)

Compile constructs — rewritten by the Vite plugin, no runtime object exists. Family: `loader.*`, `code`, `md`, `regions`, `wire`, `bake`, `image`, `$`, `source`. Shared laws: **literal arguments** (a `${…}` interpolation is a build error), AST-detected, loud `[ogygia]` build errors, zero runtime cost.

- `bake(fn)` needs `bake()` from `@ogygia/bake` beside `ogygia()` (types: `@ogygia/bake/types`; without it the build fails with `macro_needs_plugin`). It runs `fn` at build (self-contained: may use module imports, not other locals; no `$app/*`; result devalue-serializable) and inlines the answer — imports that only fed it are dropped from the output.
- `$(fn)` brands a function so a REF can cross context into an island and rebind on the far side (bound captures).

## Packaging — islands from npm dependencies

A dependency ships islands, marked components, or whole route tables by declaring its own compile surface:

```jsonc
// the DEPENDENCY's package.json
{ "ogygia": { "files": ["./src/widgets", "./src/pages/**/*.svelte", "./src/routes.ts"] } }
```

- npm-`files`-style, package-relative: bare dirs recurse, globs allowed, escaping the package errors, missing entries warn + skip.
- The app's plugin auto-discovers **direct** deps with the field — no blind node_modules scan. Declared files are compiled exactly like app `src/` (`.svelte` AND `.ts`, `with { }` marks intact), and the package is auto-added to `ssr.noExternal` + `optimizeDeps.exclude`.
- Island ids key on `<pkg>/<rel>` — install-independent (pnpm store paths never leak; prod HTML keeps matching chunks across machines).
- A dep using `with { }` marks WITHOUT declaring the field gets a **loud build warning** (marks would otherwise be silently inert).
- If your package imports `ogygia` itself, keep `ogygia` external in your lib build.

## Plugin config + env (one grammar)

`ogygia({ … })` keys — the root IS the region system. Retired keys (`regions`, `regionTtl`, `preload`, `continuity`, `content`, `freeze`, `devtools`, `profiler`) are hard errors naming the new spelling, never aliases:

- `visible: { margin }` — default rootMargin for `visible` islands/holes
- `presets: { name: { render, wake, fetch, margin, maxAge, sMaxAge, public, onExpire, revalidate, keep, prefetch, stitch } }` — named dial bundles (`with { preset: 'name' }`)
- CDN-cached hole: `{ render: 'deferred', sMaxAge: '5m', public: 'same-for-every-visitor' }` → `public, s-maxage=300`. The hole renders as a logged-out visitor (no cookies, personal headers, `locals`, address or `page.data`); reading one → `no-store` + `public_hole_read_visitor`. Never put per-user data in a module variable it reads. Kill switch: env `OGYGIA_PUBLIC_CACHE=off`
- `ttl: 3600` — capability-URL lifetime in seconds (clamped 60–86400); anonymous holes on a page a load marks shared-cacheable (`setHeaders({ 'cache-control': 'public, s-maxage=…' })`) are signed for the page's cache life, and a hole on an older cached copy renews itself (`&renew=1`) when it wakes
- `maxPageAge` — how long after expiry a cached page's anonymous hole may still renew (default 8 days, `0` = off)
- `router: false | { viewTransitions?, forms?, serverDelta? }` (defaults true/true/false)
- `plugins: [...]` — the feature packages (see Wiring). Their options live on their factories:
  - `content({ markdown?, presets? })`
  - `devtools({ dock = true, profiler? })` — `profiler: true | { secret?, path = '/__profiler', sampleInterval, maxReports, network, heap, trap, sample, sink, … }` is the ONLY profiler wiring (the handle auto-mounts it; nothing in hooks). A `secret` passed here is baked into the server bundle (for hosts with no runtime env, like Amplify); leave it out to read `OGYGIA_PROFILER_SECRET` at runtime. The dock: on in the dev server; in a build a small launcher (warned once at build) that stays off for every visitor until a browser turns it on (`?og-devtools=on`, `ogygia.devtools.on()`, the `og_devtools=on` cookie). A switched-on page is sent `private, no-store` and never stored. Keep it out of production: `plugins: [...(mode !== 'production' ? [devtools()] : [])]`. Profiler code: `@ogygia/devtools/profiler` (`span`, `instrument`), `/profiler/client` (`mark`), `/profiler/storage/sqlite|redis|postgres`
  - `postrender({ ttl, default })`, `flags()`, `federation()`, `router()` — see their sections
  - `barrels(true | { packages?, force?, keep?, importers?, followPackages?, report?, debug? })` from `'@ogygia/barrels/vite'` — barrel imports → leaf imports at transform time (dev graph + build chunk graph hold only used leaves). `true`/`{}` = every PURE project barrel (only imports/re-exports/types); dependencies opt-in via `packages` (dev pre-bundling would double a bypassed dep leaf); `force` rewrites an impure barrel and keeps `import 'barrel'`; imports carrying a region (a `with { wake }` mark, default or named) are NEVER rewritten. Build prints a report: 8 biggest barrels + count (`report: 'all'` = every barrel, `false` = silent). The old `ogygia({ barrels })` option fails the build as an unknown option (`option_unknown`, which names `barrels()`); `debarrel()` is gone
- `rateLimit: false | { max = 60, windowMs = 60_000 }` — per-IP budget on the signed island endpoint
- `sessionCookie: false | '<name>'` — seals capability URLs to a cookie (not compatible with PPR holes)
- `importKeys` — rename the `with { }` attribute keys the transform claims

Env: `OGYGIA_SECRET` (stable MACs + island-id salt across deploys; required for PPR; prod rejects short secrets) · `ORIGIN` (Kit CSRF — POSTs 403 without it) · `OGYGIA_PROFILER_SECRET` (profiler UI auth in prod) · federation keys are app-chosen names from `mintKeys()` (passed explicitly, never auto-read).

Event layer: `ogygia/events` (`add_sink`, `snapshot`), compiled in only when a plugin asks (devtools does). Tests: `@ogygia/testing` (`withOgygia(test, expect)`; the server under test lists `devtools()`).

**Writing a plugin (first-party only, UNSTABLE — no promise to outside authors):** `definePlugin({ name: '<package name>', server?: import.meta.resolve('./server.ts'), client?: import.meta.resolve('./client.ts'), options /* JSON */, enforce?, build(b) })` from `'ogygia/vite'` — it RETURNS a Vite plugin the app lists beside `ogygia()`; a factory that needs Vite hooks of its own returns `[definePlugin({…}), itsVitePlugin]`; `b.routeConfig(key)` (a key inside Kit's `config` page option, read at build, answered by `ctx.routeConfig(key)`) · `b.foreignHydrate()` · `b.macro(name, fn, { last? })` (app source only) · `b.markup(source)` · `b.events({ lazy })` · `b.measure()` · `b.views()` (the runtime sends `x-ogygia-view`; core calls owners' `viewed`) · `b.files(scan)` · `b.pageModules({ importers, files })`. Realms are NAMED by the plugin (no package export needed): the `server` module default-exports `defineServer({ setup(app), state(), handle(ctx, next), request, page, response, done, …sharedHooks })` from `'ogygia/plugin'` (hooks: `request`/`page` first-Response-wins, `response` may replace, `done` always, `handle` wraps all); shared hooks via `app.notify.x()` / `app.ask.x()` (core names: `invalidate`, `invalidated`, `lastBuild`; declaration-merge `ServerHooks`); `ctx.facts` (`storable`, `reads` (`reads.varies`; mark a read with `reads.vary(name)`, `reads.visitor` is gone), `streamed`, `cut`, `private`, `answerForm`, `sources`, `assignments`, `grant` (a page store's word: plugins never write `cache-control`), `edge`, `edgeProof`, `persisted`; merge `RequestFacts`); vary owners: `ownerHandle(owner)` from `'ogygia/plugin'`, listed in `vary.owners`; caches that keep renders open a store with `app.stores.open({ name, backend, ttl })` (walk, flights, fenced tickets, `evict`); the `client` module default-exports `defineClient({ boot({ kitPage }), hooks: { regionMount({ el, entry, urls }), regionHydrated(e), navigated(e), … } })` (RuntimeHooks; `hooks` an object literal, read by the build; an unsubscribed hook folds out; plugin order, notify-only, each call isolated) from `'ogygia/plugin/client'`. Helpers: `ogygia/plugin/utils`, `ogygia/plugin/css`, `ogygia/plugin/testing` (`startPlugin`). Docs: /docs/core/plugins.

## Postrender (Kit's prerender, at request time)

`@ogygia/postrender`, listed as `postrender()` (from `'@ogygia/postrender/vite'`) beside `ogygia()` WITH `datashake()` (from `'@ogygia/datashake/vite'`; required, else `plugin_needs_plugin`: without it every hole would look the page up and render the stored page again), stores pages at request time: a GET page whose render observed NO personalization (non-default cookie/header/locals/flag reads, cookie writes, set-cookie, non-200, streamed loads, query strings — each named in a dev note) renders ONCE on its first request, is stored WHOLE (html + headers; permanent redirects too) and is served as bytes until an invalidation clears it — Kit, loads, and Svelte never run on a hit. Stampedes single-flight (N concurrent colds = ONE render). Holes stay live: `render: 'deferred'` regions inside a stored shell fetch fresh per visitor (their capabilities mint prerender-grade; keep `OGYGIA_SECRET` stable). The name mirrors `prerender` (build time) → `postrender` (request time).

- Vite config is the switch + policy ONLY: `postrender({ ttl, default })` (TTL backstop in seconds, ≤24h). Live objects are the plain argument of a Kit handle that goes BEFORE ogygia's: `export const handle = sequence(postrender.handle({ store, edge }), ogygia.handle())` from `'@ogygia/postrender'`; `postrender.handle()` with no store = in-process LRU. It is NOT a key of `ogygia.handle()`. Wrong order = dev error naming the fix (production: one warning, still serves); no `postrender.handle()` at all = memory store + one warning with the line to paste.
- **Whole-app vs opt-in**: `postrender()` (or `{ default: true }`) = whole app on, observed-purity refuses personalized pages, opt a route OUT in Kit's own page option: `export const config = { postrender: false }`. `postrender({ default: false })` = OPT-IN: nothing stores unless a page/layout sets `config = { postrender: true }`. Merged exactly like Kit merges `config` (layouts → page, page's key wins; at one level the universal module beats the server one), read at BUILD time — literal `true`/`false` only (a computed value is a build error). Nothing is stripped: Kit accepts any key inside `config`, so no plugin invents exports in Kit's files. Opting a route in only makes it eligible, the purity check still decides. Enumerates every route with a `+page.*` (svelte / universal / server — redirect-only routes included).
- **Programmatic routes** take the same `config` in table grammar: `page(C, { config: { postrender: false } })`, `layout(name, C, { config })`, `routes(table, { config })` — merged table → layouts → page. The table registers a matcher at construction; the handle asks it for any request Kit's file router didn't claim (`route.id` null under `sequence(postrender.handle(), ogygia.handle(), app.handle)`, or a catch-all `+server.ts`). Endpoint routes and unclaimed paths follow the vite-config default. The router's default `cache-control: no-store` document stamp yields to the verdict on eligible requests (stored → `public, s-maxage`; refused → `private, no-store`; an explicit page header always wins).
- Invalidation (any server code, e.g. a CMS webhook endpoint; reaches the store/edges `postrender.handle()` was given): `postrender.invalidate('/fr/fr/solar/')` (exact URL), `postrender.invalidateWhere({ prefix: '/fr/fr/' })` (subtree = locale/section nuke), `postrender.invalidate(fn, [args])` (declared sources).
- Declared sources (the reverse index): `export const loadDoc = import.meta.og.source(async (…) => …)` — top-level `export const` only (macro laws). Every page whose render calls it files a receipt; `invalidate(loadDoc, [args])` evicts exactly the consuming pages, at origin AND every edge. `{ key: (…args) => string }` canonicalizes exotic args.
- Stores: `new MemoryStore()` (default) · `new ValkeyStore(client)` · `new UpstashStore({ url, token })` · `new CloudflareKvStore(binding)`. Edges: `new AkamaiEdge(cfg)` · `new CloudFrontEdge(cfg)` · `new CloudflareEdge(cfg)`. Fan-out is allSettled inside ogygia — one edge down never fails a publish or a request.
- The vary law is the cookie-less CDN key, formalized: DEFAULT-valued reads still store (that render IS the canonical), and once minted everyone gets the canonical copy. Truly per-visitor content belongs in a deferred hole; a page that reads a flag is stored once per variant (a forced variant keeps it per-request).
- Eligible responses are stamped `cache-control: public, s-maxage=<ttl>` plus each edge's tags (Akamai/Cloudflare prefix tags), so CDNs follow proven per-page headers instead of blanket rules. csr=true pages store the same — Kit hydrates the stored copy.
- **Self-freshening header on a stored page** (SSR'd, no deferred fallback): mark the component `with { render: 'live', wake: 'load' }` INSIDE a small island host — its HTML bakes into the stored bytes, and on served-from-store documents (the handle stamps a doc marker) it revalidates on first mount: a fresh server render with the visitor's cookies, swapped in. Anonymous traffic mints the canonical (default-valued reads store). A live region at page top level OUTSIDE any island bakes once and never revalidates — always give it an island host (dev warns).
- **Validators are page-level**: entries carry a store-time `etag` + `last-modified`, and the handle answers `if-none-match`/`if-modified-since` with a bodiless 304 — CDN revalidations (Akamai prefresh) and browser reloads of stored pages cost zero body bytes. Refused pages with no app cache-control are stamped `private, no-store` (the verdict speaks both directions).
- **Dev never serves or fills the store** — edits always re-render. The verdict still teaches: eligible pages answer `x-ogygia-postrender: would-store`; refusals print one named console note per path.
- **Serve-time stitching** (the zero-flash upgrade over live): `with { render: 'deferred', stitch: 'serve' }` (presets: `stitch: true`). The shell stores once; EVERY serve re-renders the hole server-side with the visitor's cookies and splices it into the stored bytes — personalized in view-source, first response, no JS needed. Stitched pages are per-visitor: `private, no-store`, no validators, edge-bypassed. Fail-open per hole: a failed render ships the fallback and the client fetches as a normal deferred hole. Nested islands inside stitched content wake themselves.
- **Edge stitching (ESI)**: `with { render: 'deferred', stitch: 'edge' }` keeps the EDGE copy: the page stays a normal cacheable stored entry (`public, s-maxage`, validators), the capture rewrites each edge hole into `<esi:remove>hole</esi:remove><esi:include src="<signed capability>" onerror="continue"/>` and stamps `Surrogate-Control: content="ESI/1.0"`; an ESI CDN (Akamai/Fastly/Varnish — enable ESI on the property) serves the shell from cache and fetches only the include from origin per request (personal first paint, origin renders ONE region). Degrades on its own: where ESI is not processed (direct origin, dev, CloudFront/Cloudflare) the include is inert, the fallback ships and the client fetches as a normal deferred hole. One `serve` hole on a page taints the whole page to origin-serve (its edge holes get server-stitched too). Ladder: browser (`live`) → edge (`stitch: 'edge'`) → origin (`stitch: 'serve'`). GOTCHA: the stitch MODE is part of the wrapper dedupe key (`identity.ts` strategyKey) — without it a `serve` and an `edge` hole of the same component share one wrapper and the whole page flips mode. Local proof: `pnpm demo:esi` boots the fixture behind an ESI-processing akamai emulator (+ a pass-through cloudfront one) and prints the walkthrough; deck S18 (origin) + S19 (through the edge).

## How it works underneath (why the rules are what they are)

- The transform (Vite plugin, enforce:pre, before sveltekit) rewrites a **marked import binding itself** into a virtual wrapper component — that's why the binding is portable (lists, `{@const Active = A}`, dynamic use) and why attributes must be static: SSR must emit a shell per usage site.
- SSR emits `<ogygia-region wake|render="defer" when|entry|endpoint …>` + a devalue `<script data-ogygia-props="<fp>">` sidecar (on a Kit page, all island sidecars sit at the END of the body keyed by the region's `data-og-fp`, one per distinct island; elsewhere the sidecar is the next sibling — `runtime/sidecar.ts` finds either). The page seed (`application/ogygia-page`) follows them and ships only when an island on the page reads `$page`; when it ships, island props that are `page.data` subtrees (same object OR a clone) serialize as `["OgygiaSeedRef", path]` into it (seed-refs.ts) — the client copies the node out of the seed. The runtime custom element schedules per `wake`, dynamic-imports the entry URL written **on the element** (Astro-style — the shared runtime never embeds an app-wide island map), parses props, `hydrate()`s in place. `disconnectedCallback` unmounts — SPA swaps clean up for free.
- Free-variable analysis captures host values referenced in island markup → serialized per instance; that's the snapshot law, enforced at build (mutated captures error; `$store` reads hoisted to value snapshots with a warn) and in dev (proxy warns).
- `deferred`/`live` holes fetch `GET <endpoint>?id&props&exp&sig` — a time-limited HMAC **capability URL** minted at SSR. The handle verifies the MAC before spending render CPU, renders the component server-side (cookies/remotes/await work), streams HTML back. Fetched HTML is inert (`createContextualFragment` — scripts don't run); trust root is the server MAC. Don't "sanitize" hole HTML or gate the endpoint differently — read internal/notes/INVARIANTS.md before touching any of this.
- Inside island graphs, `$app/state|stores|navigation` resolve to shims (Kit's client is uninitialized under csr=false); a page seed script provides `page.data`. Don't "fix" the shims away — that pulls Kit's router into island chunks. On csr=true documents the kit-world page thread hands the shims Kit's real `page`, so shared modules read correct data there too.
- The runtime entry is **feature-selected at build**: router, lakes, live, keep, interaction each add code only when the app's marks use them.

## Traps (each has burned an agent before)

- `import('./X.svelte', { with: { wake|render|preset } })` — **fails the build on purpose** (Vite strips attributes; there'd be no SSR shell). Host island + plain `await import()` = regular component, not an island.
- Hand-rolling `import()` + `mount()` for laziness — that's `wake: 'visible'`/`'idle'` with SSR HTML and a signed boundary already.
- A block-level island (`<div>`-rooted) placed inline in a `<p>` **hydrates twice** (parser hoists it out). Inline placement needs a `<span>`-rooted component; the framework warns.
- Making a `deferred` region interactive "somehow" — it never ships JS. Nest a `wake` island inside its component.
- `csr = true` for one interactive widget — mark one import instead. Conversely, one island wrapping the whole page = `csr = true` with extra steps.
- Reading context in an event handler — read during setup, keep the reference.
- `$store` read in a snippet crossing into an island = frozen VALUE snapshot (auto-hoisted, warned with a trace). Wanting it live means a wired class / `og_derived`, not the store.
- Two wire codecs with the same `id` clobber each other in the session Keep (dev warns).
- `maxAge: 60` = 60 **seconds** on a deferred hole (HTTP), 60 **ms** on live/remount (JS staleness). Use duration strings (`'1h'`, `'30s'`) and the trap disappears.
- `app.$infer` is type-only — READING it at runtime throws. `export type App = typeof app.$infer`.
- Yielding a component from a server-only module in a streamed page/mount fallback without `with { region: 'raw' }` — no client leg, bake errors loudly into the slot's error card.
- Streamed pages: status/title/headers flush with the FIRST yield; later `setHeaders` are lost.
- Federation deferred holes are shell-signed capabilities (the browser picks nothing), so there is no open-proxy surface; `federate({ expose | widgets })` with no peer keys serves unsigned (loud warn — `open: true` only on purpose).
- Federation failover: an origin ARRAY per peer is a replica pool — reads walk it; **POSTs never fail over** (pinned to primary).
- Dev ≠ prod: SSR query seeding degrades to refetch in dev; the mutation proxy is dev-only; `import.meta.glob` behavior can differ between dev and build. Verify data flows against `pnpm build` + preview.
- Docs-site routes: forgetting `export const load = docs.load` (404s/redirects/checks) or `entries` (prerender misses leaves).

## In this monorepo

- Build, test and verify a change: `CONTRIBUTING.md` and `AGENTS.md`. Every package is in `packages/<name>/src`.
- Design/trust rationale: `internal/notes/INVARIANTS.md`, `internal/notes/config.md`. Docs source of truth: `apps/docs/src/content/docs`.
- This file is the skill's one source. The `ogygia` package's build ships it, up to this part, as `skill/SKILL.md` (`packages/ogygia/scripts/skill.ts`); `packages/ogygia/test/skill.test.ts` fails when the copy differs, and `packages/content/test/skill-site-build.test.ts` builds an app from the `file=` blocks of the two setup sections.
