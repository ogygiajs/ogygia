# Foreign DOM in regions — the smell the design-system incident exposed

**B. The unstated law.** ogygia's own HTML transforms already obey "post-SSR transforms must be
invisible to hydration" — verified: hooks.ts touches only `</head>`/`</body>` appends and
head `modulepreload` link rewrites, never region DOM. But the law is tacit: no test guards future
ogygia transforms, and no docs warn app authors that their `transformPageChunk` (or their A/B
snippet) can corrupt islands. Write the law down in both places (a docs constraints section +
an internal test asserting handle() transforms leave region bytes untouched).

**D. Known coupling, same family (no action).** The runtime manufactures Svelte anchor comments
(the `#hydrate` envelope insertion, "verified against svelte 5.56") — the same private protocol
the DS middleware tripped over. Ours is deliberate, tested, and version-pinned; note it in the
law doc as the one place ogygia itself speaks the anchor protocol.
