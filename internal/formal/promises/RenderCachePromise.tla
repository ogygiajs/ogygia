---- MODULE RenderCachePromise ----
\* What the server's render cache owes the calls that render a region through it, from the JSDoc of
\* `cached_render` and `render_cache_key` (packages/core/src/server/render-cache.ts) and the flags
\* docs (apps/docs/src/content/docs/15-flags/12-caching), with no mechanism. A call asks for a
\* region's render, cached under a key (the region and the visitor's session) or not at all; it ends
\* with an answer (some render's HTML, or none), with its render's failure, or by leaving.
EXTENDS Prelude

\* render_cache_key: "Each part is its own key field, so two calls whose parts differ never share
\* an entry". cached_render: "The key holds the visitor's session seal, so a render is never served
\* to another visitor." A call's answer was rendered for its own key.
OwnKey(answered, got, asked) == answered => got = asked

\* cached_render: "`cache` is `undefined` or `ttl <= 0` for a dynamic hole: every call renders,
\* nothing is shared or kept." A dynamic call's answer is its own render's; a dynamic render is
\* never kept and reaches no other call.
RendersOwn(dynamic, answered, by, self) == (dynamic /\ answered) => by = self
NeverShared(shared, dynamic_render) == shared => ~dynamic_render

\* cached_render: "One render per key in flight (#244): a call for a key that is rendering joins
\* that render." Calls wait on one render of a key at most, and a cached call that asks for a key
\* that is rendering waits on that render.
OneInFlight(renders) == renders <= 1
Joins(rendering, cached, waits_on, render) == (rendering /\ cached) => waits_on = render

\* cached_render: "A null render is shared while it flies and never kept." "A render that fails
\* fails every call that joined it, and is not kept."
NeverKept(kept, what) == kept => what \notin {"null", "throws"}
SharedAlike(joined, got, rendered) == joined => got = rendered

\* cached_render: "a call whose request leaves (#245) leaves the render, which goes on for the
\* calls still waiting on it and stops only once every one has left; the render is handed the
\* flight's signal." A shared render's signal is aborted exactly when no call waits on it.
StopsWhenAllLeft(aborted, waiting) == aborted <=> ~waiting

\* The flags docs: "A render that read a flag per visitor (a forced variant, an assignment that
\* isn't sticky) is kept only if its key names the visitor. For a visitor without a session it isn't
\* kept at all, so two visitors in different variants never share a render, and a visitor who asks
\* while another visitor's render is in flight gets their own." A render that read the visitor is
\* kept only under a session, and a visitor without one gets only their own.
KeptOnlyNamed(kept_personal, named) == kept_personal => named
OwnVariant(got_personal, anonymous, by, self) == (got_personal /\ anonymous) => by = self

\* cached_render: "The cache is bounded: 64 MB of HTML and 500 entries (each weighs at least its
\* share of the bytes), least recently used first out." The weight kept is at most the bound, and
\* an entry let go for room was used no later than any that stays.
Bounded(weight, max) == weight <= max
LeastRecentFirst(dropped_used, stays_used) == dropped_used <= stays_used

\* cached_render: "A hit returns the memo; a miss renders via `render_body(signal)" ... "then caches
\* for `ttl` seconds." A cached call that asks for a key kept is answered at once with what is kept,
\* and what a call gets from the cache was kept less than `ttl` ago.
HitsWhenKept(kept_when_asked, answered_with_it) == kept_when_asked => answered_with_it
WithinTtl(hit, age, ttl) == hit => age < ttl

\* cached_render's report: "told what happened: `hit` (served without rendering: the memo, or the
\* render in flight it joined), `miss` (rendered and stored), `none` (not cached: a dynamic hole, a
\* render too heavy to keep, a null render, a render that failed, or a copy rendered because the
\* joined render read what the key does not cover)." A call that ends with an answer or a failure
\* is told once, and told that; one still waiting is told nothing yet.
Told(ended, told, how) ==
    /\ Len(told) <= 1
    /\ ended => told = <<CASE how \in {"memo", "joined"} -> "hit"
                           [] how = "stored" -> "miss"
                           [] OTHER -> "none">>

\* The calls still waiting on a render; the ones that ended.
Waiting(st) == st \in {"waiting", "alone"}
Ended(st) == st \in {"done", "failed", "left"}
====
