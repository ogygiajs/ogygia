---
'@ogygia/rewrite': patch
---

The restorer splits `og-shadow` and `og-keep` on any HTML whitespace (tab, line feed, form feed, carriage return, space), so `og-shadow="a\nb"` adopts both sheets and `og-keep` with a tab keeps the attribute it names.
The restorer trims only HTML whitespace from a custom element's class and from the dev check's attribute values, so a no-break space is kept as part of a class and a style.
A web component's own class tokens survive an island's hydrate when Svelte's `class` spans several lines: Svelte's tokens split on any HTML whitespace.
