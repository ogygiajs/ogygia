/**
 * `ogygia/plugin/utils` — small helpers several plugins need. No context, and nothing Vite must
 * compile: safe to import anywhere (a browser bundle, Node with no Vite).
 */

/** Sticky 32-bit FNV-1a — uniform and deterministic, not cryptographic. */
export { fnv1a32 } from '../contract/hash.ts';
/** A plugin's opaque handle for its vary owner (`ogygia/plugin`'s `ownerHandle`), from the entry
 *  Node loads with no Vite: a plugin package an app keeps external (`ssr.external`) imports it
 *  here, as `ogygia/plugin` reaches `.svelte` files. */
export { ownerHandle } from './owners.ts';
/** Running under the Vite dev server: never a build, whatever `NODE_ENV` said. */
export { dev_server as isDevServer } from '../dev-server.ts';
/** An attribute value with `&` and `"` escaped (unchanged, uncopied, when it has neither). */
export { escape_amp_quot as escapeAttr } from '../escape.ts';
/** Text content with `&`, `<` and `>` escaped (unchanged, uncopied, when it has none). */
export { escape_text as escapeText } from '../escape.ts';
/** Code written inline in a `<script>`: its text made to hold no `</script` and no `<!--`, so the
 *  element ends where it should (what `script()` does for ogygia's own inline code). */
export { close_safe as closeSafe } from '../script.ts';
/** Whether a URL is one a browser would run as script (`javascript:`, `vbscript:`, `data:`), its
 *  scheme read as the URL parser reads it. Self-contained: its source runs as is. */
export { is_script_url as isScriptUrl } from '../script-url.ts';
/** The regex `\s` over one char code: ASCII whitespace and the Unicode spaces. */
export { is_space as isSpace } from '../server/html-scan.ts';
/** HTML from a template, each value escaped for where it sits (text, a quoted attribute, a URL
 *  attribute); `Html` values (from `html`, `attr`, `trustedHtml`) are markup placed as is.
 *  `html.svelte` is for markup written into a Svelte template (.svelte / .svx source): every
 *  value's `{` and `}` escaped too, so an author's text never becomes an expression. */
export { html, attr, trusted_html as trustedHtml, Html, type HtmlValue } from '../html.ts';
/** HTML text made plain again (a `<title>`'s content): its character references decoded. */
export { decode_text as decodeText } from '../html.ts';
/** The candidates of a `srcset` value (each URL, where it sits, its descriptor), split as the HTML
 *  spec splits one: a comma inside a URL is the URL's. */
export { srcset_candidates as srcsetCandidates, type SrcsetCandidate } from '../srcset.ts';
/** A byte- and count-bounded LRU map (a process-local cache that can never grow without bound). */
export { SizedLru } from '../server/sized-lru.ts';
/** The receipt tag one `(source, args)` call files, or null for a function not declared with
 *  `import.meta.og.source`. */
export { source_tag_of as sourceTag } from '../source.ts';
/** A block of text written indented in the source, with its common indent and its leading and
 *  trailing blank lines gone; as a tag, values go in after (a long or multi-line string). */
export { dedent } from '../contract/dedent.ts';
/** The Standard Schema interface (standardschema.dev): validate a value with any schema library. */
export type { StandardSchemaV1, StandardResult, StandardIssue } from './standard-schema.ts';
/** The stable cross-build key for a markup module's own scoped CSS. */
export { content_css_key, content_css_key as contentCssKey } from '../contract/content.ts';
/** A vary's `og-vary` member, and the hash of its edge sources (the `x` a proving edge returns
 *  with its key), for a vary's carrier under the app's `VidMint`. */
export { source_hash as sourceHash, vary_member as varyMember } from '../server/vary-member.ts';
