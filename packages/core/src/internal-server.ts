/**
 * Internal server-only region helpers used on the SSR / region-endpoint graph.
 *
 * **Not a public API** — do not import from app code.
 *
 * @packageDocumentation
 * @internal
 */
import { note_stream } from './server/personal-response.ts';
import { facts_of } from './plugin/facts.ts';
/** Signer for deferred regions — SSR-only (the client region binding never imports this). */
export { make_region_endpoint } from './server/region-endpoint.ts';
/** A held region's server render to HTML — the one copy every region binding calls. */
export { render_region_html } from './server/render-region-html.ts';
/** Where the handle hands each request's stats: the profiler's store (`@ogygia/devtools`). */
export {
	set_request_stats_sink,
	type RequestStatsSink,
	type BatchHoleStats,
	type HoleRequestStats,
	type HoleStat,
	type IslandInteractivity,
	type IslandStat,
	type OgygiaRequestStats,
	type SeedKeyStat
} from './server/request-stats.ts';
export { mark_personal } from './server/personal-response.ts';
/** A stream core does not make itself (the server router's): its headers left (`streams`), or an
 *  error card went out in it (`stream_card`, a cut render: never kept for another). */
export function stream_note(request: Request, cut?: 'stream_card'): void {
	note_stream(facts_of(request), cut);
}
/** Two `resolve()` option sets as one, each page transform called on its own object. */
export { compose_resolve_options } from './plugin/server.ts';
/** The hole render cache (the endpoint's cached render), for a plugin's tests. */
export { cached_render, render_cache_clear, render_cache_key } from './server/render-cache.ts';
/** The owner (a scope) of a server request: what the request starts goes when it ends. */
export {
	cleanup_failed,
	current_request_scope,
	request_local,
	request_scope
} from './plugin/request-scope.ts';
export { islands_endpoint, is_islands_endpoint } from './server/endpoint.ts';
/** The cookies a request sets, for an answer a plugin builds outside Kit's `resolve`. */
export { CookieCarry, refused_after_answer, visitor_not_saved } from './server/cookie-carry.ts';
/** The server's coded error, for a plugin's own failure (`code` names it; its link explains it). */
export { OgygiaError } from './messages/server.ts';
/** Says on the server that a part of a streamed page failed after the page went out. */
export { late_failed } from './server/late-wire.ts';
/** The per-address budget the region endpoint charges; the profiler's login spends one too. */
export { RateLimiter } from './server/rate-limit.ts';
/** The production floor for a signing secret (UTF-8 bytes). */
export { MIN_SECRET_BYTES } from './server/hmac.ts';
/** A request body read up to a byte cap, whatever its headers say (federation's routes). */
export { read_capped, type BodyRefused } from './server/capped-body.ts';
// the page markup's vocabulary and its tag reader
export * from './wire-markup.ts';
/** The empty-region style a head (or a fragment holding regions) carries. */
export { EMPTY_REGION_STYLE_TAG } from './empty-region-style.ts';
/** Notes an inline style the page writes, so its hash joins the page's CSP. */
export { note_inline_style } from './server/inline-styles.ts';
/** A federation peer answers a request with a fragment of its page: its kind is `fragment`. */
export { note_fragment } from './server/view.ts';
/** The vary store's in-memory backend (the peer-doc cache's). */
export { memory_backend } from './server/vary-memory.ts';
/** A vary's tag (`og.v.<hash>`): what an evict by vary reaches, here and across a federation hop. */
export { vary_tag } from './server/vary-key.ts';
/** The Request the running code belongs to, or undefined outside one. */
export { current_request } from './plugin/facts.ts';
/** A store as core opens it, with its shared render (`share`), and a shared render's answer. */
export { ticket_answer, type CoreVaryStore } from './server/vary-store.ts';
