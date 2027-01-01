# Ogygia invariants

Why certain designs exist — and what breaks if you “simplify” them.
Security and performance audits should read this before changing trust boundaries.

Every section ends with an `**Enforced by:**` line: the rules (`rule_…`), lint rules (`ogygia/…`),
tests and checks (`path` or `path > name`) that fail when the invariant breaks. CI fails a section
with no line, or a line naming something that does not exist (`internal/checks/invariants.ts`).

---

## HOLE-TRUST — signed same-origin HTML for deferred regions

**What:** The runtime fetches a capability URL and inserts the HTML it answered. Every string becomes DOM in one module, `packages/core/src/runtime/html-sink.ts`: region HTML is parsed with `setHTMLUnsafe` into a template of a document with no browsing context (inert: nothing in it is built or run until it is inserted; declarative shadow roots attach), then grafted or swapped in (`replaceChildren`); a fetched page is parsed with `DOMParser`. The sink takes only a `VerifiedHtml`, and only its vouchers make one, each named by what it checked (a same-origin endpoint whose answer stayed same-origin, a page fetch that landed on this origin, HTML the page itself holds, an answer of the app's own remote transport). Scripts in that HTML do **not** run; event-handler attributes would.

**Why:** Deferred / SWR regions are MPA-equivalent: the HTML is produced by _our_ SSR under a verified HMAC. Trust root is the **server MAC**, not the client.

**Do not:**

- Pipe hole HTML through a generic sanitizer (DOMPurify etc.) without allowing `ogygia-region` and lake structure — it silently breaks holes.
- Treat absolute `endpoint` URLs as a primary XSS bug; mint always emits a **path-only** URL. The client same-origin check is defense-in-depth for prior HTML injection.

**Client check:** `is_allowed_region_endpoint` + final `response.url` origin, for a hole's own fetch and for a batch of holes alike; a soft refresh merges only a page that landed on this origin. Abort in-flight fetches on disconnect.

**Enforced by:** `ogygia/html-sink`, `internal/lint/html-sink.test.ts > package source that turns a string into DOM, or casts to VerifiedHtml, is refused`, `packages/compiler/test/audit-fixes.test.ts > allows same-origin relative and absolute; rejects cross-origin`, `packages/core/test/browser/batch-same-origin.test.ts`, `packages/core/test/browser/soft-refresh-foreign-landing.test.ts`

---

## CODE-ORIGINS — island code loads from the app's own origins only

**What:** The runtime imports island code only from the page's origin, its own (Kit's `paths.assets`), and the origins the server writes on the runtime's script (`data-og-origins`: plugins add theirs through the `codeOrigins` shared hook, federation its peers'; a request adds what its render learned in `facts.codeOrigins`, federation the own runtime origin of each peer fragment it used, taken only from an answer of that peer's configured origins). The server writes it once, at head time (`runtime_first`). It reads them once, from the head's first runtime script (the server's, placed before any markup; no attribute there means no extra origin), at boot. Anything else is refused (`island_code_refused`). A region's `src` is kept as its identity's location only when it is the same island's built file (`og-region.<iid>.<hash>.js`) on the identity's origin. The restorer never sets an `on*`, `srcdoc` or script-URL attribute from `og-r`.

**Why:** `entry`, `src` and `og-r` are markup. Markup that cannot run script by itself (a rich-text field, a sanitizer that keeps custom elements and unknown attributes) must not become script through ogygia, and under `'strict-dynamic'` the runtime's `import()` is trusted, so a CSP would not stop it. One injected `src` must not re-point the code of every region with that identity.

**A retry's status:** whether a failed retry's own file came is read from its resource timing. WebKit's has no status, so the runtime asks the same URL once with a `HEAD` (`import-again.ts` `status_told`, 5 s at most). A code origin that answers without CORS (a CDN that sends no `Access-Control-Allow-Origin`) rejects that ask, which reads as no response: the retry falls back to the download rule's backoff (`network.ts` `download_next`), never to a stuck loader or a reload (`packages/core/test/import-again.test.ts`). A page whose CSP `connect-src` does not allow the code origin blocks that ask the same way, and it reads the same: no response. A server that does not take `HEAD` (405, 501) says nothing of the file, so its answer reads as no status too (`runtime/status-told.ts`, `packages/core/test/status-told.test.ts`).

**Do not:**

- Call `import_file` with anything but a `CodeUrl` (only `runtime/code-origins.ts` makes one; the type stops the rest).
- Re-read `data-og-origins` after boot, or from a script outside the head (a later one would widen the list).
- Accept a location that is not the same island's file, even on the page's own origin (an uploaded `.js` is on it too).

**Enforced by:** `packages/core/test/browser/code-origins.test.ts`, `packages/core/test/code-origins.test.ts`, `packages/federation/test/code-origins.test.ts`, `packages/rewrite/test/browser/restore.test.ts` (the og-r case)

---

## CAPABILITY-URL — bearer token in the query string

**What:** `?id=&props=&exp=&sig=` is a time-limited bearer capability. MAC integrity ≠ confidentiality.

**Why:** Stateless edge-friendly rendering without a prop store. Props must survive the wire for defer/SWR.

**Defaults:**

| Knob            | Default        | Why                                                                                     |
| --------------- | -------------- | --------------------------------------------------------------------------------------- |
| TTL (`ttl`)     | **3600s** (1h) | Harvested URLs age out; long enough for typical tabs. Clamp `[60, 86400]`.              |
| `sessionCookie` | **off**        | Prerender / shared CDN HTML cannot bind a request cookie. Opt in for personalized HTML. |

**Do not:**

- Force `sessionCookie` on by default (breaks prerendered defer holes).
- Put secrets in defer props and expect the URL to hide them — use Referrer-Policy (`no-referrer` on region responses) and keep secrets out of captured props.
- Move props into `localStorage` “for confidentiality” — XSS then reads all of them.

**Enforced by:** `packages/core/test/property-refusals-seed.test.ts > any one signed field changed: refused the same way, never rendered, never a 500`, `packages/core/test/capability-expiry.test.ts > is always valid for more than ttl/2 and at most ttl`

---

## PAGE-SEED — `application/ogygia-page` on `csr=false`

**What:** `ogygiaHandle` injects a document-level devalue snapshot of `page` (including `data` / `form` / `error` when serializable).

**Why:** Islands use `$app/state` / `$app/stores` shims. Without a seed, `page.data` is empty under `csr=false` (Kit only serializes it when `csr=true`).

**Invariant:** Same **client visibility** contract as Kit `csr=true`. Stock `csr=false` without ogygia keeps load data server-only — enabling ogygia changes that. Document it; do not treat it as an accidental leak.

**Do not:** Strip `data` by default without an opt-in API for islands that read `page.data` (would break real apps).

**Enforced by:** `packages/core/test/page-seed-lane.test.ts > JSON lane: native text`, `packages/core/test/page-seed-lane.test.ts > a reducer that throws on the plain base itself: no seed, never a throw (the page still ships)`, `packages/core/test/document-seed.test.ts`

---

## SECRET-SPLIT — empty client secret, SSR-only mint

**What:** `virtual:ogygia/secret` is `''` on the client; sign/verify stubs no-op. SSR uses `OGYGIA_SECRET` or a per-build baked fallback. Sign/verify **HKDF-derive** a MAC key (`ogygia-mac-v1`); when `OGYGIA_SECRET` is set, region ids use a separate HKDF salt (`ogygia-id-salt-v1`). Region capabilities are minted as v3 (`&v=3`): `capability()` from `@ogygia/machine` with no nonce, its length-prefixed message naming the capability, its version and its audience (the islands endpoint), so links stay byte-identical within an expiry window (`packages/core/test/region-capability.test.ts`). Only v3 is verified: a capability without `v` (the older `v1|`/`v2|` MACs, ogygia 0.12.x and earlier) is an earlier build's page's, whose runtime cannot run this build's answer, so it is refused as `shape` before any HMAC, renewal and batch included, and its page keeps its fallback (#1769, `packages/core/test/older-build-capability.test.ts`). Production builds reject an `OGYGIA_SECRET` shorter than 16 UTF-8 bytes.

**Why:** Browsers must never mint capabilities. Multi-instance deploys without a shared env need the baked fallback so all replicas agree. Domain-separated keys + length-prefixed fields close classic MAC footguns without requiring the env var on every local demo.

A client build fails (`secret_in_client_chunk`) when a chunk or asset holds a signing secret, or a chunk holds a module that signs. A capability signs its render id (`r`) and its "wakes" mark (`w=1`: the endpoint renders the answer inside an island, as its hydrate does) among its fields.

**Do not:** Embed the real secret in a client chunk. Fail production builds only when you are ready to require env everywhere (local demos still need the fallback). Change the MAC version string without a deliberate invalidate of in-flight capability URLs.

**Enforced by:** `packages/machine/test/capability.test.ts > fields cannot trade text across a boundary`, `packages/core/test/signing-key.test.ts > falls back to the build key without a runtime OGYGIA_SECRET`

---

## PROBE-THEN-RENDER — rate limit ordering

**What:** Pre-HMAC probe limiter → verify MAC → render limiter → render (with process concurrency gate). The order is a machine (`packages/core/src/server/region-request.ts`: received → prechecked → probed → verified → charged → rendering → sent, or refused) that a GET, a renewal and each hole of a batch walk, so rendering or charging the render budget before verify is an illegal move. Each hole of a batch POST is probed, verified and charged on its own, and one call asked twice in a batch renders once.

**Why:** Forged floods must not burn render CPU or reveal id existence (uniform 403). A batch must not buy more renders than the same holes asked one by one.

**Do not:** Charge the render budget before verify. Charge a batch once for all its holes. Trust `X-Forwarded-For` when `getClientAddress()` fails — fail closed (429).

**Enforced by:** `apps/palaestra/e2e/region-rate.spec.ts > a forged flood is all 403, never 429, and a valid request still serves after it`, `packages/core/test/region-request-order.test.ts`

---

## RENDER-TIMEOUT — race without true cancel

**What:** `Promise.race` with 10s timeout; concurrent renders capped (`REGION_RENDER_CONCURRENCY`).

**Why:** Svelte `render()` has no AbortSignal. Timeout stops _waiting_; work may continue until the isolate finishes. Concurrency + rate limits bound damage.

**Do not:** Assume timeout frees CPU instantly. Isolating renders in workers is the real cancel story (out of default scope).

**Enforced by:** `packages/core/test/concurrency.test.ts > a body past its deadline is abandoned: its caller gets the timeout, its slot goes on`, `packages/core/test/sim/render-gate.test.ts > keeps its promise in every order (limit, deadlines, leaving, turn order)`, `packages/core/test/policies.test.ts > render and stream: one try; a render within 10 s, a quiet stream past what its server may take for a part`

---

## HOLE-CACHE — every region response says how it may be cached; one request per hole

**What:** A hole is dynamic by default: its answer is `cache-control: no-store`. A hole that opts in (a signed `ttl`, e.g. the `maxAge` preset) is `private, max-age=<ttl>` (never on a renewed answer). Every other region response (a refusal, an error, a keep-fallback 204) is `no-store`. No region response is ever `public` or carries `s-maxage`, and every one carries `Referrer-Policy: no-referrer`. A `defer: 'load'` hole's request starts in the head during the parse (`early-holes.ts`: one data block, one constant inline script), and the runtime takes that request over as the hole's flight, so each hole is asked for once with no cache between them.

**Why:** A region answer can hold one visitor's render and its URL is a capability: no shared cache may keep either. A response with no `cache-control` is heuristically cacheable (a 204 too). A `<link rel="preload" as="fetch">` used to make the early start and needed a cacheable answer for the runtime to reuse; WebKit never hands a preload to a later `fetch()`, so every hole was asked for, and rendered, twice there (#404).

**Do not:** Send a region response without an explicit `cache-control`. Make a hole cacheable by default. Let a shared CDN store a region response. Bring back a preload for the early start.

**Enforced by:** `apps/palaestra/e2e/server-islands.spec.ts > the opt-in cache path (maxAge: '1h' preset) carries a signed ttl + private max-age`, `packages/core/test/browser/early-holes.test.ts`

---

## HOLE-CACHE-FACTS — a kept render names the page facts it read

**What:** A cached hole that reads `page.data` is keyed by its page and by the tag of the facts this visitor's lookup gave (a SHA-256 of the data answer's text). The key is built after the lookup, so a cache hit pays a lookup too. A render that read looked-up facts its key does not name is never kept: facts read by another hole's lookup in the same batch, the empty page of a failed lookup, and facts that stream (later chunks are not in the text) included. The facts an answer carries in its facts script, and the version a nested hole's address takes from them, are reads of them too. The keys an answer's facts script carries are the ones its own islands asked for: each hole render keeps its islands' asks in its own read set, so a hole that reads no page data, batched beside one whose islands ask, carries no facts and stays kept.

**Why:** A lookup runs the page's loads with the visitor's inputs (cookies, `authorization`, `accept-language`, the client address, `platform`). A layout that sets the locale from `accept-language`, or the user from a cookie, makes facts that differ per visitor even with no session cookie. Keyed by the page URL alone, a kept render served one visitor's page data to the next (#2371).

**Do not:** Key a page-reading render by its page URL alone. Keep a render made from a failed lookup. Hash the facts by re-serializing them (a streamed promise or a transport type would hash the same for different values).

**Enforced by:** `rule_kept_unkeyed_read`, `packages/core/test/hole-cache-page-visitor.test.ts > second in a batch is never served to the next visitor (it shares the first hole’s lookup)`, `packages/core/test/hole-cache-page-visitor.test.ts > is still kept, and carries no page data of the other hole’s islands`, `packages/core/test/render-cache-page-identity.test.ts > is not kept when it reads the empty page a failed lookup left`

---

## KEPT-FACTS — a page view's facts reach only its own browser's holes, as its page render had its server data, and for at most the keep time

**What:** A page render that mints a hole reading `page.data`, and answers 2xx, keeps its facts in the process for `FACTS_KEPT_MS` (5 s, one internal constant in `server/kept-facts.ts`): a late hole reuses its page's facts for at most 5 s. It keeps them only on a route the build knows (not in dev) whose `page.data` no universal load (`+page.ts`, `+layout.ts`) can change (`route_page_nodes[route].universal === false`). The build reads every form a module can export `load` in, and one it cannot read (a destructure, an export assignment, an escaped name, a module that does not parse) counts as a universal load: never kept. They are kept as text: JSON when that gives back what devalue would (`plain_facts`: plain objects with no symbol or own `__proto__` key, arrays without holes, strings, booleans, null, finite numbers but -0, Dates with a time noted by place, each object once, nothing written by its own `toJSON`), else devalue's text with the app's transport; data neither writes whole (a function, a streamed promise) keeps nothing. The address is the visitor (the cookies the browser carries next, every header `plugin/reads.ts` calls personal but `cookie` and `referer`: identity headers a proxy adds included, `sec-` headers the browser sets about the request not; the client address, or none when Kit cannot give one), the page href, the keyed version its holes carry (`pv`) and the signing key's fingerprint. `pv` is 64 bits of an HMAC under the region key over that same text (and the Dates' places), labelled by how it was written, so no one makes one without the page's HTML and two data told apart by the text never share one. Which requests may render from them is one table, `KEPT_FACTS_READ`: a GET hole or the holes' batch POST whose page-reading holes all carry one `pv`; remote calls never. Such a request renders, from its own parse of the text, the page render's server data shaped as its lookup shapes it: universal-load keys are never kept, and when the lookup would leave out the page's own load (A5) its keys are taken out. When every node's keys are known, a kept key no node's answer names (the build's answer is wrong) makes it look up; so does a mask that cannot be told from the build's answer (a layout whose keys are not known or can return one of the page load's keys). A write (any request but GET, HEAD, OPTIONS and the holes' own batch) that passes ogygia's handle in this process puts every page view its browser kept out of date when it begins and when it ends: a keyed `world()` by client address and `user-agent` (at most 4,096 browsers: past that every kept page view is out of date at once, a miss, never stale data), stamped when the page request began. A cached hole rendered from kept facts is keyed by their tag (a hash of how they were written, the Dates' places, the route, params, the lookup's mask and the text), so only a visitor whose facts are byte-equal is served it.

**What it does not promise:** (1) A hit is the page render's server data, not a fresh lookup. Kit's lookup (`event.fetch` of `__data.json`) carries only some of the request's headers (`cookie` by path, `authorization`, `accept-language`, `origin`) and is a data request (`isDataRequest`). A server load that reads another header (`user-agent`, an identity or geo header a proxy adds) or `isDataRequest` gives the page render, and so a hit, one answer and a lookup another; with N instances which a hole gets depends on where it lands. The build cannot tell which loads read those, so this is stated, not prevented. (2) For up to the keep time (5 s), a hole can render its page view's facts after a write this process does not hear of from that browser key: one served by another instance, one from another address (dual stack, a network hand-off), one that never passes ogygia's handle (another origin, an earlier handle in `sequence()` that answers it), or a GET that changes what the server holds. The hole then shows the data its page showed, never newer and never another visitor's. (3) When a route's keys are not all known (some node's answer is `true`), a wrong "no universal load" answer from the build is not caught at the hit.

**Why:** A hole's lookup runs the page's server loads again. Its page render already had the facts. A hit that gave a hole a universal load's keys, or a page load's keys the lookup leaves out, or an error page's data, would make a hole's output depend on which instance answered for reasons no app chose. A key without every personal header would hand one visitor's facts to another whom only a proxy's header tells apart; a version made from lossy text (JSON writes a Map as `{}`) would name another visitor's data alike. One object shared by two requests would carry one hole's write into another's render.

**Do not:** Keep facts for a route a universal load can change, one the build does not know, or a page that did not answer 2xx. Read an export form the build does not know as "no load". Give a hit a key a lookup leaves out, or one no node's answer names when every node's keys are known. Address kept facts by `pv` alone, by anything a request can set without being that browser, or by a list of headers of their own (use `is_personal_header`). Version or keep them by a lossy text. Decide who may read them anywhere but `KEPT_FACTS_READ`. Let a remote call read them. Hand two requests one object. Keep a lookup's answer there.

**Enforced by:** `packages/core/test/render-page-kept.test.ts > a route with a universal load: hit and miss give the same page.data (its server part)`, `packages/core/test/render-page-kept.test.ts > a hole whose lookup leaves out the page's own load: hit and miss give the same page.data`, `packages/core/test/render-page-kept.test.ts > a key the page's render saw that no load's build answer names: the hole looks its page up, as a miss does`, `packages/core/test/render-page-kept.test.ts > a key the page's render saw that no load's build answer names, on a hole that reads every key: the hole looks its page up, as a miss does`, `packages/core/test/render-page-kept.test.ts > a page that answered with an error status keeps nothing: its holes look the page up`, `packages/core/test/render-page-kept.test.ts > which requests may render from kept facts is one table: a hole or batch whose page-reading holes carry one pv`, `packages/core/test/render-page-kept.test.ts > a write an earlier handle answers before ogygia’s sees it: a hole in the keep window still renders the page view’s facts`, `packages/core/test/render-page-kept.test.ts > a server load that reads a header its lookup does not carry: a hit gives what the page render saw`, `packages/core/test/render-page-kept.test.ts > a hole from another visitor never reuses them`, `packages/core/test/render-page-kept.test.ts > a visitor told apart from another only by a proxy header looks its own page up`, `packages/core/test/render-page-kept.test.ts > C1 (r2): an identity header a proxy adds tells visitors apart`, `packages/core/test/render-page-kept.test.ts > data whose JSON is equal but whose devalue text differs carries another pv`, `packages/core/test/render-page-kept.test.ts > the same JSON with a Date in another place carries another pv`, `packages/core/test/render-page-kept.test.ts > any value plain_facts writes comes back, its Dates put back, as devalue writes it`, `packages/core/test/render-page-kept.test.ts > a hole woken after a remote command looks its page up`, `packages/core/test/render-page-kept.test.ts > a write while the page renders: the facts it kept are from before it, and are not used`, `packages/core/test/render-page-kept.test.ts > a hole that changes page.data never changes what another hole of the page gets`, `packages/core/test/render-page-kept.test.ts > two visitors whose kept facts are equal share the render; another visitor gets their own`, `packages/core/test/render-page-kept.test.ts > a forged pv looks its page up`, `packages/core/test/render-page-kept.test.ts > a remote call rendering for the page looks it up`, `packages/core/test/reads.test.ts > an identity header a proxy adds is a personal read (a render that reads it is never shared)`, `packages/core/test/render-page-kept.test.ts > sec-fetch-user, which a browser sends on a navigation and not on a fetch, does not tell the page from its holes`, `packages/compiler/test/page-reads-build.test.ts > each page route says whether a universal load can change its page.data (a +page.ts or +layout.ts that exports load)`, `packages/compiler/test/route-universal-load.test.ts > load destructured from an object`, `packages/compiler/test/route-universal-load.test.ts > an escaped name in a specifier`, `packages/core/test/sim/page-facts-kept.test.ts > pinned: a hole after a write never renders the page's facts from before it (seed 314)`

---

## SPA-HEAD — merge allowlist / deny dangerous tags

**What:** SPA head merge skips `<base>` and dangerous `meta[http-equiv]` (refresh / CSP / set-cookie; `packages/core/src/runtime/head-deny.ts`), and the head never gains one after the first document (the rule `rule_head_adopted`, in dev and at the end of every e2e test). Only `script[type=module][data-ogygia-runtime]` is retained across navigations, and only the first document's own: a fetched page's runtime script is never adopted, even at another address (`never_adopted`, #2236), and the rule reports one that came later. The router starts only when `meta[name=ogygia-router]` is present **and** the document is not Kit-booted (`csr=true`). Navigating toward a Kit-bootstrap HTML response does a full load.

**Why:** Adopting `<base>` rewrites relative capability fetches. Keeping every module script forever leaks memory across SPA pages. Dual routers on a Kit page would fight click interception — gradual migration needs the router (switched on by the `ogygia-router` meta tag) to stay off on `csr=true` routes.

**Do not:** Assume SPA body swap can boot Kit inline scripts (it cannot — that is why Kit targets full-load).

**Do not:** Re-enable “keep all module scripts” without a runtime marker. Prefer HTTP CSP headers over CSP meta (meta is mergeable).

**Owned head tags:** a head tag a region writes (its region sheets, the `ogygia-kit-island` stamp) names its owner, `data-og-owner` = the outermost island’s fingerprint. The server skips a region the browser already has (`x-ogygia-known`) and every tag its inner regions write with it, so the merge keeps an unlisted owned tag while a region with that fingerprint stays (`release_head_nodes`, #806, `e2e/head-owner-kept.spec.ts`). The attribute is a space-separated list: a sheet several outer islands share is written once, naming the first, and the page's tail lists the rest (`<script type="application/json" data-og-owners>`, sheet identity → fingerprints); the router adds those, and the owners a later page's copy names, to the tag, and keeps it while any is on the page (#854, `test/browser/shared-sheet-owners.test.ts`).

**Known limit (island file sheets, #3068):** an island file’s load claims the unowned head stylesheet links whose URL its build lists (`__og_css`, `CodeSheets` in `region-sheets.ts`), not only the ones its own preloader added. A link with the same URL that other code placed first (client Kit code, a peer built before the list) is claimed too, and leaves with the last page that runs the file. The browser does not say which script added a link, and the preloader adds none for a URL already in the head, so the URL is the only tie between a file and its sheet. Code that placed such a link and still needs it after that page is left without it until a full load.

**Enforced by:** `rule_head_adopted`, `packages/core/test/browser/spa-head-deny.test.ts > a fetched page’s <base> and refresh / CSP / cookie metas are never adopted, in any case`, `packages/core/test/browser/router-nav-claims.test.ts > a later page of the same build whose runtime script has another address adds none: the head keeps its own, with the newest answer’s mark`

---

## ISLAND-GRAPH-SHIMS — `$app/*` only for island importers

**What:** Client `$app/state|stores|navigation` resolve to shims when the importer is in `island_graph`.

**Why:** Kit’s client page is uninitialized under `csr=false`; islands still need a working `$app/*`.

**Do not:** Remove shims to “fix” shared-module confusion — that pulls the Kit router into island chunks. Isolate with `?ogygia-island` only as a careful follow-up.

**Enforced by:** `packages/compiler/test/island-closure-alias.test.ts > the marked script helper leaves the client transform importing the SHIM`, `packages/core/test/kit-shim-surface.test.ts`

---

## LAKE-PLACEHOLDER — no lake JS on the client

**What:** Client build rewrites lake imports to the render-nothing `ClientBindingStub.svelte` (`compiler/region/emit.ts` `rewrite_lake_import_to_placeholder`); SSR keeps the real component. Runtime lifts/restores SSR DOM around hydrate.

**Why:** `hydrate: 'none'` means zero lake client JS.

**Do not:** Import lakes through dynamic components that add comment envelopes the restore path cannot round-trip (LAKE-ENVELOPE).

**Enforced by:** `packages/compiler/test/audit-fixes.test.ts > rewrites default lake imports`, `apps/palaestra/e2e/lakes.spec.ts > /lakes: frozen region, island-in-lake, inert lake button, remount cache + swr`

---

## NESTED-DEGRADE — one interactive tree

**What:** Island-in-island hydrates with the parent; server-island-in-island renders inline (`defer` ignored).

**Why:** Nested custom elements + separate hydrate schedules double-hydrate and break context.

**Enforced by:** `apps/palaestra/e2e/nested.spec.ts > SSR: exactly ONE waking ogygia-region (outer); inner degrades inline`, `apps/palaestra/e2e/nested.spec.ts > browser: single hydration`

---

## SOFT-INVALIDATE — `invalidateAll` does not body-swap

**What:** `invalidateAll()` / `invalidate()` bust the SPA HTML cache, re-fetch the current URL,
merge `<head>`, and refresh `application/ogygia-page` + `application/ogygia-remote` seeds **in
place**. No `body.replaceWith`, no view transition, no island remount, no live query-map clear,
no auto-refresh of live queries. Does **not** fire `beforeNavigate` / `afterNavigate` (Kit soft
invalidate is not a navigation). Soft fetch abort/generation is separate from hard `navigate()`
so an invalidate cannot cancel an in-flight click nav.

**Why:** Kit remote `form()` always calls `invalidateAll` on success. A full SPA navigate+VT was
tearing down live islands and could re-paint stale SSR HTML (in-memory remotes / multi-isolate).
Kit’s own invalidate re-runs loads without destroying the tree — soft invalidate matches that.

**Do not:** Route form success through `navigate(location.href, { replace: true })`. Fire nav
hooks as `type: 'goto'` from soft invalidate. Auto-refresh every live query on soft invalidate.
Islands that need fresh remote data should `.refresh()`, or Kit single-flight
`submit().updates(query)` **paired with** server `requested(query, n).refreshAll()` (updates alone
only sends keys + skips invalidate — without `requested`, the POST has no `q` and live
`.current` stays stale). Hard remount + VT only on real route change.

**Enforced by:** `packages/core/test/browser/soft-refresh-page-on-screen.test.ts > invalidateAll while a navigation waits refreshes the page on screen, not the next one`, `packages/core/test/browser/sim-router.test.ts`

---

## QUERY-LIVE — Kit owns SSE

**What:** `query.live` is Kit’s remote SSE. Ogygia reuses Kit’s client remote primitives. On SPA
body swap: clear SSR seeds _before_ `replaceWith` (old islands still mounted); _after_ it (old
disconnected, kept ones still in the page, new hydrates still awaiting), release the
`query_map` / `live_query_map` entries whose holders all left. A holder is a region whose island
looked the entry up or made it while it hydrated; an entry no island held is Kit’s to keep.
The remote cache singleton lives on `globalThis` so Vite duplicate-module loads still share maps.

**Why:** Abort on `request.signal` is Kit’s job. Infinite `while (true)` generators are normal;
disconnect cancels. Kit’s `LiveQuery.#start` is `once()` — reusing a spent instance after nav
never opens SSE again (stuck on pending / “connecting…”). Clearing too early throws
“No cached query found” mid-unmount. A per-module `new RemoteCache()` breaks SPA clear when
the runtime chunk and island graph resolve the shim to different module ids.

**Do not:** Treat public demo `query.live` as an ogygia ServerIsland vulnerability. Do not clear
instance maps in `prepare_spa_document` (pre-swap). Do not clear them whole after the swap either:
a kept island’s live query then freezes and its next read throws (#817,
`e2e/live-query-kept.spec.ts`, `test/remote-cache-holders.test.ts`).

**Enforced by:** `packages/compiler/test/audit-fixes.test.ts > clear_remote_seeds leaves live/query instance maps intact`, `packages/compiler/test/audit-fixes.test.ts > remote_cache is shared via globalThis across re-imports`

---

## LIVE-ORDER — a static held region shows the frame store's answer, recorded as it paints

**What:** A static held region (`packages/core/src/runtime/live-program.ts`) shows what the frame store holds at its address, as the store orders it, and records what it shows in the step that paints it (a baked region's first tick records the value it was served with, which the server already painted): a paint that never lands (the region left while its answer waited on a stylesheet, or another paint took over) records nothing, so that answer paints when it next reaches the region (put back, or the next write).

**Why:** The store's order is not transitive when versioned and unversioned answers mix, so a region follows the store instead of judging answers itself. A record written before its paint lands names an answer the page never got, and the region skips that answer until the store moves past it (#3100).

**Known limit:** an orderless live value (made by hand, never decoded in the browser, so never written to the store) paints only its own region, and a first one never shows over an answer the store already holds at its address (`live-program.ts` `apply_live`: it stands before every answer there).

**Enforced by:** `packages/core/test/browser/live-leave-ready-wait.test.ts > a static held region that leaves while an answer waits on its stylesheet paints that answer once put back`, `packages/core/test/browser/live-baked-first-tick.test.ts > a baked held region shows the store’s answer on its first tick, when the store moved past the value it was served with`, `packages/core/test/browser/live-baked-first-tick.test.ts > a baked held region whose first tick runs after it left says it is live once, when put back`, `packages/core/test/browser/live-put-back-store.test.ts > a put-back does not repaint a tick the store dropped, when an answer asked before the tick lands after it`, `packages/core/test/browser/live-put-back-store.test.ts > a first tick no write judged does not beat newer data in the store`, `packages/core/test/browser/live-value-judged.test.ts > a held value no decode wrote does not repaint an answer the store holds when it reaches a second region`

---

## PAGE-CSR — a page's csr is Kit's rule; a layout's world derives from its pages

**What:** `compiler/kit.ts` computes every `+page.svelte` leaf's Kit-effective csr exactly the way Kit does — the option-file chain root → page dir (`+layout.*` then the page's own `+page.*`), deepest declaration wins — walked ONCE per routesDir and memoized (`page_worlds`). Every other csr decision DERIVES from that map:

- a **page host's** compile world is its own entry;
- a **`+layout.svelte` host** has NO world of its own — it folds the pages at/below its dir: all true → strip (Kit hydrates every page it serves), all false → island world, mixed → shared world (islands kept; `documentIsCsrTrue` degrades per document at runtime); no pages below → its own chain;
- the runtime `csr_true_routes` set is the same map's true entries.

**Why:** A layout serves pages; judging it by its own partial chain is wrong the moment a `csr` declaration lives below it. That exact shape (`csr = false` only in a deep catch-all, root layout undeclared) stripped a consumer's root Header/BootEffects to plain while Kit shipped no client for those pages — dead chrome everywhere.

**Do not:**

- Read `export const csr` ad hoc anywhere else — go through `page_worlds()` / the exported kit.ts helpers (one walk, one truth).
- Strip a layout when ANY page below it is csr=false.
- Read a route file around `ctx.routes` (its `text`, `listing` and `at` inputs): an answer that reads the disk itself is not told of the dev watcher's file events (`Routes.touch`), so it goes stale.

**Enforced by:** `packages/compiler/test/route-csr.test.ts` (declaration forms × chain shapes × layout folds × file events, plus the transform strip/keep seam), `packages/compiler/test/queries.test.ts` (dev answers after random edits equal a cold reader's), `packages/compiler/test/fs-seam.test.ts` (no direct disk read left), `apps/palaestra/e2e/deep-csr.spec.ts` (real build of internal/repro-deep-csr, browser truth in both worlds).

---

## RESPONSE-MARK — a document's side channels are read only from its own response

**What:** Every response has one random mark, made on the first ask for its request (`server/response-mark.ts`). It is written as `data-og-mark` on the head runtime script (`head-presence.ts` `runtime_first`, so every head path stamps it, the handle's and `document()`'s) and on every side channel the response writes into the document: the page seed, the remote seed, the page context root, the holes record and the devtools events. The client reads a channel only when it bears the mark of its document's head runtime script (`runtime/response-mark.ts` `server_channel` / `server_channels`, the door for every document-level channel the runtime reads; the second door is Kit's env reader, `runtime/kit-env.ts` `env_channel`, which spells the same read again because it may import nothing of the runtime's, KIT-PUBLIC-ENV); no mark there means no channel is read. A navigation keeps the live runtime script, so it takes the next document's mark and code origins (`adopt_response` in `router-nav.ts` `merge_head`; the origins are read again as at boot, #1045). Only well-formed server events pass `ingest` (#879).

**Why:** Page markup (a CMS block, an HTML field rendered raw, a sanitizer that keeps scripts of a type that does not run) can carry a script of any of these types, before or after the server's. It cannot know a mark made for this response, so islands get the server's page data, remote values, context and hole endpoints, and the dock shows only what the server recorded (#881, #893).

**Do not:**

- Read a document-level channel by its type or marker alone, or read the mark from anywhere but the head runtime script.
- Put the mark after the tag's other attributes: a repeated attribute keeps its first value, so leading it beats a mark the markup wrote on the tag.
- Write a side channel of a response with another request's mark, or with none.

**Enforced by:** `packages/core/test/browser/side-channel-seeds.test.ts` (every channel, before and after, a fetched document, an unmarked one), `packages/core/test/browser/side-channel-seeds.test.ts > Kit's env reader finds the channel the runtime's door finds, in every document shape`, `packages/core/test/browser/devtools-feed-own-render.test.ts` (devtools), `packages/core/test/head-presence.test.ts` (the mark on every placement), `packages/core/test/response-mark.test.ts` (one mark per response, on the holes record).

---

## CONTEXT-CURSOR — one slot for the region being hydrated

**What:** The region the runtime is hydrating (the anchor a cross-island `context.get()` walks up from) and the foreign island it is delegating to another build (`set_foreign_hydrate`) each live on one `globalThis` slot under a `Symbol.for` key (`packages/core/src/current-region.ts`). The runtime writes them; the context feature and the `$app/*` shims read them.

**Why:** The context feature is bundled apart from the runtime, and a federated island's build is another bundle again: each has its own copy of the module. A module-level variable would be one slot per copy, so the reader would see `null` while the runtime is hydrating, and a nested `get()` would find no context.

**Do not:** Keep the cursor in a module variable or behind an import the other bundle does not share. Move it into a module with heavy imports (it lives alone so the boot stays small).

**Enforced by:** `packages/core/test/current-region-slot.test.ts > two copies of the module share the region being hydrated, and the foreign island`

---

## COMMENTS-ARE-TESTS — a comment's why lives in a test, not in prose

**What:** Package source holds no free comments. What a comment knows (a rule, a reason, a past bug) is moved into something that fails when it stops being true: a test named after the behavior, a DST seed, a rule, a lint rule or a type. Only then is the comment deleted. What stays: JSDoc on exports (it feeds the API reference and hovers), tool directives with a reason, and `// @why <outside fact> (test: file › name)`, one line, for a fact no test can hold, naming the test that pins it.

**Why:** A comment goes stale without anyone noticing; a test fails out loud. Deleting a comment without moving its why throws the knowledge away, so deletion is never the aim, only the last step.

**Do not:** Delete a comment whose why has no test yet (flip the code; if nothing turns red, write the test first). Reword an old comment instead of moving it. Add a free comment to new code. Write a `@why` that names no test, or a test that does not exist.

**Enforced by:** `internal/lint/structured-comments.test.ts > free comments and block comments are reported; tool directives pass`, `internal/lint/structured-comments.test.ts > a @why passes only above its statement and when its test exists`. The rule is an error in `.oxlintrc.json` for each package that has reached zero (the compiler first); elsewhere `internal/checks/new-comments.ts` refuses new ones while the sweep goes on.

---

## KIT-CLIENT-BUILD — a csr=false-only app still gets Kit's client build

**What:** When every route node is `csr = false`, SvelteKit skips its client build, and the islands then have no `_app/immutable` output, no client manifest and no runtime to load. The compiler predicts Kit's skip with Kit's own rule (`clientBuildWillSkip` in packages/compiler/src/kit.ts: a node is `csr = false` by its option chain) and, when Kit would skip, injects a hidden `csr = true` route (`KEEP_CLIENT_DIR`) for the build, removed after. A worker build (Kit's analyse and prerender) neither injects it nor sweeps it.

**Why:** Kit's skip is Kit's private build logic, not a promise. If the rule changes (another condition, another place), the prediction goes wrong without a word: either the keep-alive route is missing and a csr=false-only app ships islands with no client, or it is injected where it is not needed.

**Do not:** Predict the skip by any other rule than Kit's, or keep the injected route after the build.

**Enforced by:** `packages/compiler/test/canary/kit-build.test.ts > skips its client build, as the compiler predicts`, `packages/compiler/test/canary/kit-build.test.ts > keeps its client build while one route node is csr=true, as the compiler predicts`, `packages/compiler/test/csr-skip.test.ts > every node explicitly csr=false (layout AND pages) → skip (the adapters-fixture shape)`, `packages/compiler/test/csr-skip.test.ts > the injected keepalive dir is invisible to the prediction`, `packages/compiler/test/keep-client-worker.test.ts`, `apps/palaestra/e2e/adapters.spec.ts` (a built csr=false-only app loads its runtime on every adapter)

---

## KIT-CSR-FALSE-ASSETS — a csr=false page links the CSS of what it rendered

**What:** SvelteKit links every route node's client `stylesheets` from the node's CLIENT module graph, on csr=false pages too (the `modulepreload`s it links on csr=true pages only). A region host that imports many marked components (a block registry) would put every one of their sheets in the page's head, rendered or not. The compiler stubs a region host's client imports (packages/compiler/src/region/emit.ts, the render-nothing registry stubs), so the client graph holds only what the page placed, and the rendered islands' CSS reaches the page through the region-CSS channel.

**Why:** Kit's linking is Kit's private render logic. If Kit starts linking by what the server rendered, the stubs become unneeded; if it starts linking more (another graph), unrendered CSS lands on the page again and first paint slows.

**Do not:** Let a region host's client import reach Kit's client graph whole.

**Enforced by:** `packages/compiler/test/canary/kit-build.test.ts > links every route node's client stylesheets on a csr=false page, rendered or not`, `apps/palaestra/e2e/head-budget.spec.ts > SSR: linked stylesheets carry the rendered islands only, within budget`, `apps/palaestra/e2e/head-budget.spec.ts > SSR: a registry behind a plain helper module gets the same treatment`

---

## KIT-PUBLIC-ENV — a page Kit never starts gets Kit's public env from its server

**What:** Kit 3's browser `$app/env/public` reads its dynamic public variables (`public: true, static: false`) from Kit's boot payload: `globalThis.__sveltekit_dev.env` in dev, `payload.env` in a build. Only Kit's client boot fills it, so on a `csr = false` page an island that imports the module threw on import (#2177). The compiler patches the module (packages/compiler/src/kit-patches.ts, `KIT_PATCHES`, the one table of Kit module patches) to read Kit's payload first and otherwise `kit_env()` (core runtime/kit-env.ts). That reads the `application/ogygia-env` side channel, which the server writes beside the page seed (core server/env-seed.ts): Kit's `rendered_env` (what Kit sends as `env` on a csr=true page, public variables only), devalue-serialized beside the build that wrote it (`{ build, env }`), with the response's mark (RESPONSE-MARK), on its own ask (one ask record with the page seed's keys, but not under the page feature's bit: `$app/env/public` reads no page), and only on a page where a region asked (`region_reads_env`: the island's client chunk closure holds Kit's env module; fail-open in dev and for an unknown entry). The client module holds no value, so dev reads an edited variable on the next load. Kit's module runs as soon as a region's module runs, which can be before any lazy runtime chunk took the boot's link (the hydrate core loads beside the region's module; a hover warm loads it ahead of the replay chunk), so the reader finds the channel on its own, by the mark of the head runtime script, and imports nothing of the runtime's: its warning's chunk loads only when it has something to say. The build's identity (`kit_env_build`, compiler kit-patches.ts) ships in every page with a channel and in the browser's reader, so it is a digest of four values that are not secret, and of nothing else: its package name (package.json `name`, `''` when there is none), Kit's resolved `paths.base`, its app dir, and Kit's resolved `version.name`. Base and app dir are in every URL Kit serves; Kit serves `version.name` at `<app dir>/version.json`; Kit and ogygia send the package name nowhere else, but ogygia treats it as not secret: only the digest of the four ships, and since base, app dir and `version.name` are served, someone who guesses the package name can check the guess against the 12-character digest. ogygia reads `paths.base` and `version.name` off Kit's own setup plugin, which holds Kit's resolved options, in the resolved config's final plugin list (vite/kit-dirs.ts `kit_identity`, KIT-CONFIG), never Vite's `base`, which Kit sets to `./` in a build; with no setup plugin in that list (Kit 3 has no svelte.config.js to fall back on) neither is read. No file of the source is read for it, so it tells nothing of any source file (a server-only file, a remote file, an island's code, a comment, an SSR-only path, a type import): no guess of a secret in the source can be checked against it, and no source edit moves it. It holds no path, so one app under two roots or built from two working folders has one identity. Kit's default `version.name` is fixed once per process (two config loads in one process give one name), so both legs of a build and a whole dev session see one, and a host and a federated peer built in other processes differ; an app that pins `version.name` (to a commit hash, say) keeps reproducible builds, one identity on every build of that version. The residual: two apps with the same package name, base and app dir share an identity when they pin the same `version.name` or are built in one process, and then one's reader takes the other's public env. With no `version.name` read (no setup plugin, so no `paths.base` either) it is made from the package name and app dir and `kit_env_version_unread` says so (naming `sveltekit()` in vite.config), so two apps with the same package name and app dir share one. It is made once per build and kept on the compiler's build state, which the client leg's context carries on, so a build's two legs bear one; dev makes it from the package name, base and app dir with a fixed `dev` in place of Kit's `version.name` (`KIT_ENV_DEV_VERSION`), as Kit's own dev payload global is the fixed `__sveltekit_dev`, so a dev server's server module and browser reader bear one from the start, before the app has any dynamic public variable, and two dev servers of one app, started at two times, write one page (#2211: with Kit's time-based default `version.name` in it, every dev restart wrote another channel, and a page compared across two dev servers differed). Two dev servers of two apps with the same package name, base and app dir share one identity in dev, the same residual as two builds that pin one `version.name`. It is a constant in the browser's reader (`ogygia:boot/kit-env`) and in the server module, built and in dev, which writes it beside each channel (`kit_env_build()`); the reader takes the env only from a channel that bears its own. Dev's module destructures Kit's global even when every variable is static, so in dev it is always patched (to an empty env when it reads no dynamic variable); the empty module Kit writes for an app with no `src/env.js` is left as it is, and says nothing. A page where a region asked carries the channel even when the env holds no variable: an empty env is the server's answer, so the reader reads it as empty and says nothing, and `kit_env_missing?why=absent` means only that the server never answered (#2211: Kit 2's `public_env` holds only the `PUBLIC_*` variables that are set, so an app with none set read `{}` and warned on every page). Only a server that reads no env (no Kit) writes no channel, and never asks the identity. A router page writes the channel in its head; the router's head merge keys a marked inline script by its mark too, so one response's channel never stands for the next one's. A region whose code reads Kit's dynamic public env says so: the server stamps `needs="env"` on it (server/region-needs.ts `region_needs`: `region_reads_env`, now the island's client chunk closure holding the reader a patched module imports, `KIT_ENV_READER_ID_RE`; fail-open in dev and for an unknown entry; never on a page Kit starts, whose payload has the env), in the page, in a server island's answer, in a remote call's, and the runtime waits for each need before it imports or warms the region's module (runtime/region-needs.ts `needs_met`, in entry-locations.ts `import_entry` and island-warm.ts), reading the need off the element, or off a fetched page's tag for a router or hover prefetch. For `env` it loads, once per app for the document, the `env.js` Kit serves (runtime/env-need.ts: a lazy chunk, out of the boot graph; `plainFlights` kept once settled; a failed load settles too, and Kit's module reads an empty env and says `kit_env_missing?why=unfetched`), from a URL of its own, never the markup's: this app's is Kit's `<base>/<app dir>/env.js` (`kit_env_url`, compiler kit-patches.ts `kit_env_path`) on the document's origin; a federated peer's is beside its own files, `<home>/env.js`, where the home is the folder above the region identity's `ogygia/og-` (runtime/kit-env.ts `env_home`). It keeps each app's env under that home on one global (`env_store`), and Kit's patched module hands the reader its own `import.meta.url`, whose home (the folder above its `immutable/`) names the same app, so a peer's island reads the peer's env and a host's the host's (#2221); this app's is kept under `''` too, for a URL with no home (dev). Markup can only ask for a wait. A page whose region needs env and wakes at load preloads `env.js` (a tail hint). A prerendered page's island reads what the deployed server's `env.js` answers, as Kit's prerendered csr=true page does (#2212). Until the channel below is gone, a module with no loaded env reads the channel as before. Limits: a peer whose assets are on another origin than its server (Kit's `paths.assets`) loads `env.js` from the assets origin and, with none there, reads an empty env; in dev a peer's URLs have no home, so a peer's island there reads the host's env. Kit 2 rides the same channel (#2211): its browser `$env/dynamic/public` (`export const env = <Kit's global>.env;`, `globalThis.__sveltekit_<hash>` built, `__sveltekit_dev` in dev) and its explicit `$app/env/public` (`__sveltekit/env/public/client`, `const env = <Kit's global>.env;`) are virtual modules of Kit's Vite plugin, patched by two more `KIT_PATCHES` rows to read Kit's global first and otherwise `kit_env()`; `region_reads_env` counts both ids (`KIT_PUBLIC_ENV_CLIENT_RE`); and the server module reads what Kit 2's page render sends as `env`: `public_env` from Kit's `runtime/shared-server.js` (compiler kit.ts `kit_shared_server`), or `rendered_env` from `__sveltekit/env` when `__SVELTEKIT_EXPERIMENTAL_EXPLICIT_ENVIRONMENT_VARIABLES__` is on. A Kit 2 with no `src/runtime/shared-server.js` says `kit_env_server_missing` once per build, naming Kit's folder, and its regions read an empty env. ogygia reads that file from the Kit that runs `sveltekit()` (compiler kit.ts `running_kit`: the folder of Kit's own `$app` alias, read after Kit's config hook; else the Kit the app root resolves), so a vite.config outside the app root, where the root resolves another copy, still reads the running Kit's `public_env`. Every bare `@sveltejs/kit` import follows the same Kit (#2426): ogygia dedupes it to the app root only when the root's Kit is the running one, and otherwise resolves it from inside the running copy (compiler kit.ts `other_running_kit`, the `ogygia:kit` plugin's `resolveId`), so an `error` or `redirect` the app or core throws is the class the running Kit checks for, and a path only the root's copy exports fails to resolve rather than mixing the two copies (packages/compiler/test/kit-running-vite.test.ts). A `$app` alias shaped like Kit's into a folder that is not `@sveltejs/kit` says `kit_app_alias_not_kit` and falls back to the root's Kit; the canary's check that the server module renders exactly Kit's payload env holds the rest. On a csr=true Kit 2 page the patched `$env/dynamic/public` reads Kit's global as before, so ogygia's reader chunk loads there and is never called, as on Kit 3. Kit 2 apps bear the same build identity, read off Kit 2's setup plugin (its `api.options.kit`). Everything above (the prefetch and region-answer cases of #2219, a federated peer, a prerendered page) holds for Kit 2 the same way.

**Why:** Both ends are Kit's private code: the generated module's text, and `rendered_env` in `<sveltekit:generated>/env/config.js`. If Kit changes the read, the patch finds no anchor and says `kit_env_unpatched`, and so does a module whose anchor is there but whose read of `env` is not one the patch knows as dynamic (a string or a comment that names `env` reads nothing). The patch finds strings and comments with one regex scan, not a parse, so two shapes Kit never writes there are read wrongly: a template literal holding `${env.X}` reads as a string, so its dynamic read is missed, and a regex literal holding `/*` or `//` (such as `/\/*/`) reads as a comment. Kit writes its values with devalue's `uneval`, which writes quoted strings and `new RegExp(…)`, never either shape; if Kit's module ever holds one that hides its dynamic read, the canary's check that the patch sees the app's dynamic variable in the module Kit generated (`generates every module the patch table patches, in the text each row reads`, dev and build) fails. If it moves `rendered_env`, the server's import breaks the build. The identity reads Kit's resolved `paths.base` and `version.name` off Kit's setup plugin, also Kit's private API; if Kit stops holding them there, or holds others than its build ships (`__SVELTEKIT_PATHS_BASE__`, `__SVELTEKIT_APP_VERSION__`), the canary's config checks (`honours ...`, and on Kit 3 `reads a set paths.base as Kit's identity, ...`, which sets a base other than `''`) fail, and before that, a build says `kit_env_version_unread`. An identity hashed from the source was tried first (#2192, up to its 18th review): review after review found server-only code it could reach (a remote file's imports, a server region, Kit 3's wider server-only names `[/.]remote\.[^/]+$`, `[/.]server\.[^/]+$`, any `/server/` folder), and the hash took in comments, SSR-only paths and type imports regardless.

**Do not:** Inline env values into the client module (dev went stale until a restart; a build never had them). Send anything but `rendered_env` (private variables must never reach the page). Write the channel on a page no region asked for it on. Read the channel through the boot's link, or take an env another build wrote. Make the build's identity from any file of the source.

**Enforced by:** `packages/core/test/browser/kit-env-unlinked.test.ts > a region's module that runs before any lazy chunk took the boot's link reads the env its page carries`, `packages/core/test/browser/kit-env-answers.test.ts > a channel another build wrote (a federated peer's region on the host's page) reads as an empty env, and says kit_env_missing`, `packages/compiler/test/kit-env-build.test.ts > the build's identity on Kit's env channel (KIT-PUBLIC-ENV)`, `packages/compiler/test/kit-env-build.test.ts > the build's identity on Kit's env channel (KIT-PUBLIC-ENV) > reads no file of the source: editing any file, server-only, island or other, leaves it as it was`, `packages/compiler/test/kit-env-build.test.ts > the build's identity on Kit's env channel (KIT-PUBLIC-ENV) > changes with Kit's version.name: one app built at two times (Kit's default name) has two identities`, `packages/compiler/test/kit-env-build.test.ts > the build's identity on Kit's env channel (KIT-PUBLIC-ENV) > differs for another app: another package name, base or app dir`, `packages/compiler/test/kit-env-build.test.ts > the build's identity on Kit's env channel (KIT-PUBLIC-ENV) > one app under two roots, built from two working folders, has one identity`, `packages/compiler/test/kit-env-build.test.ts > the build's identity on Kit's env channel (KIT-PUBLIC-ENV) > a pinned version.name gives one identity on every build of the app, whatever its source`, `packages/compiler/test/kit-env-build.test.ts > the build's identity on Kit's env channel (KIT-PUBLIC-ENV) > when Kit's version.name could not be read: made from the other values it has (with no setup plugin, the package name and app dir), and kit_env_version_unread says so once`, `packages/compiler/test/kit-env-build.test.ts > the build's identity on Kit's env channel (KIT-PUBLIC-ENV) > a build makes its identity once, kept on the build its next leg's context carries on: both legs bear one`, `packages/compiler/test/kit-dirs.test.ts > kit.files.routes / kit.outDir > Kit's paths.base and version.name: off Kit's own plugin in the resolved plugin list, as Kit resolved them; neither read when no such plugin is in it`, `packages/compiler/test/vite-hooks.test.ts > transform > Kit 3's $app/env/public (KIT-PUBLIC-ENV) > the identity is made of Kit's version.name as Kit's own plugin resolved it: another name, another identity; one pinned name, one identity`, `packages/compiler/test/vite-hooks.test.ts > transform > Kit 3's $app/env/public (KIT-PUBLIC-ENV) > the identity is made of Kit's paths.base, not Vite's base, which Kit sets to './' in a build: two apps that differ only by paths.base have two identities`, `packages/compiler/test/vite-hooks.test.ts > transform > Kit 3's $app/env/public (KIT-PUBLIC-ENV) > Kit's setup plugin is read off the resolved plugin list, so one another plugin adds is found: its version.name is read, and nothing is said`, `packages/compiler/test/vite-hooks.test.ts > transform > Kit 3's $app/env/public (KIT-PUBLIC-ENV) > an app on Kit 3 with no Kit setup plugin in its resolved plugins says kit_env_version_unread, naming sveltekit() in vite.config, not svelte.config.js`, `packages/compiler/test/vite-hooks.test.ts > transform > Kit 3's $app/env/public (KIT-PUBLIC-ENV) > dev: the server module bears the identity its browser reader is bound to from the start, before the app has any dynamic public variable`, `packages/compiler/test/canary/kit-build.test.ts > honours files.routes, outDir, appDir and a zero inlineStyleThreshold, as the compiler reads them, and Kit's resolved paths.base and version.name as its identity reads them`, `packages/compiler/test/canary/kit-build.test.ts > reads a set paths.base as Kit's identity, the value Kit defines, not Vite's base`, `packages/core/test/browser/kit-env-warning-lost.test.ts > a page with no env channel whose warning chunk does not load still reads an empty env, and leaves nothing unhandled`, `packages/compiler/test/canary/kit-build.test.ts > generates every module the patch table patches, in the text each row reads`, `packages/compiler/test/canary/kit-build.test.ts > sends its server module's rendered_env as a csr=true page's payload env`, `packages/compiler/test/vite-hooks.test.ts > Kit 3's $app/env/public (KIT-PUBLIC-ENV)`, `packages/core/test/server-seed-word.test.ts > Kit's public env (KIT-PUBLIC-ENV)`, `packages/core/test/browser/side-channel-seeds.test.ts > Kit's public env reads the server's channel, not one the page markup carries before it`, `packages/core/test/browser/router-nav-claims.test.ts > a page's marked side channel in the head is that page's, after a page that carried the same text`, `packages/core/test/browser/kit-env-answers.test.ts > a prefetch from a page with no env channel: the island it warms reads an empty env and says kit_env_missing`, `packages/core/test/browser/kit-env-answers.test.ts > an island inside a region answer, on a page with no env channel, reads an empty env and says kit_env_missing`, `packages/core/test/server-seed-word.test.ts > Kit's public env (KIT-PUBLIC-ENV) > a region rendered for a page (a server hole, a remote call) carries no env channel in its answer, even when an island in it imports it (#2219)`, `packages/compiler/test/runtime-boot-svelte-free.test.ts > island-side modules reach the runtime only through its handles > runtime/kit-env.ts imports no boot module`, `packages/compiler/test/page-mark.test.ts > page mark > $app/env/public reads no page: Kit's public env ships on its own ask`, `packages/core/test/server-seed-word.test.ts > Kit's public env (KIT-PUBLIC-ENV) > the channel bears the identity the server module answers as each page is written, not one kept from an earlier page with the same env`, `apps/palaestra/e2e/kit3.spec.ts > SvelteKit 3: build + dev on the packed ogygia (self-building fixture) > dev: an app started with no dynamic public variable reads its first one once it is added, and its static value once it is static again, with no warning`, `packages/core/test/server-seed-word.test.ts > Kit's public env (KIT-PUBLIC-ENV) > none ships where ogygia reads no env (no Kit), and that page never asks the build's identity`, `packages/core/test/server-seed-word.test.ts > Kit's public env (KIT-PUBLIC-ENV) > a page whose region asked, on an app whose public env holds no variable, carries an empty env: an empty env is an answer, not an absence (#2211)`, `packages/compiler/test/vite-hooks.test.ts > transform > Kit 3's $app/env/public (KIT-PUBLIC-ENV) > an app on a Kit 2 whose shared-server module is not where ogygia reads it says kit_env_server_missing once, naming Kit's folder, and its server reads no env (#2211)`, `apps/palaestra/e2e/kit3.spec.ts` (a dynamic variable on a csr=false page, built and in dev, and an edited default in dev; an interaction region that reads it, opened straight and reached by the router from a page with no env), `apps/palaestra/e2e/kit-dynamic-public-env.spec.ts` (Kit 2: a region that imports Kit 2's dynamic public env module on a csr=false page, built and in dev), `apps/palaestra/e2e/kit3.spec.ts > SvelteKit 3: build + dev on the packed ogygia (self-building fixture) > production build, served with a dynamic public variable the build never had: every island that reads it reads the server's value`, `packages/core/test/browser/kit-env-needs.test.ts`, `packages/compiler/test/vite-hooks.test.ts > transform > Kit 3's $app/env/public (KIT-PUBLIC-ENV) > Kit 2's $env/dynamic/public and explicit $app/env/public (#2211)`, `packages/compiler/test/island-deps.test.ts > Kit's public env map (KIT-PUBLIC-ENV) > an island whose closure holds Kit 2's $env/dynamic/public, or its explicit $app/env/public, reads it (#2211)`, `packages/compiler/test/canary/kit-build.test.ts > ogygia's server module renders the env Kit sends in a csr=true page's payload` (every Kit, dev and build, and Kit 2 under explicit env variables)

---

## DEV-SERVERS — each open dev server, and the bridge its modules read

**What:** A dev server's generated server modules read the compiler serving them through that server's own dev bridge (compiler dev-bridge.ts `open_dev_bridge`: one `Symbol.for` global per dev server, under a key of its own, holding the dev `fn_manifest()`'s reader, which reads the compiler the plugin session holds when it is asked). The load hook finds the server a module is loaded for (by the hook's environment) and writes that server's key into the module's text, so two `ogygia()` instances of one root open at once (a restart) each read their own compiler, and a module of a closed server reads nothing once its plugin serves no open server. A late load for a closed server whose plugin still serves another reads that server's bridge, which reads the same session's compiler. Only a load that writes the bridge's key looks its server up. One plugin list passed to two dev servers keeps one session: each server's modules read their own bridge, and both bridges read that one session's compiler (an older limit). Each plugin keeps a registry of the dev servers it serves: each `configureServer` adds its server, with its environments and bridge key, under that server's own scope, so a closing server leaves it, and its bridge, by itself. A hook runs on the open server holding its environment, else the newest one it serves still open, and what the compiler hands out once (moved modules, closure marks, route answers, a host's islands) is dropped from every open server it serves, and so is a deleted island entry's full reload, while a replay stays on the server that heard the event; a plugin reads only the servers it serves, never another ogygia()'s on the same root.

**Why:** Vite loads a generated server module once, while what it reads changes as dev runs; and a restart opens the new dev server before the old one closes, or one plugin list serves two servers, so a change heard by one server must reach every server it concerns.

**Do not:** Keep one "current" dev server in a variable, or let a closing server take another's state with it.

**Enforced by:** `packages/compiler/test/vite-hooks.test.ts > the dev bridge: what a dev server's generated server modules read off the compiler serving them`, `packages/compiler/test/vite-hooks.test.ts > the dev bridge: what a dev server's generated server modules read off the compiler serving them > a dev server's late load after it closed reads the bridge of the server the same plugin still serves: both bridges read one session's compiler`, `packages/compiler/test/vite-hooks.test.ts > the dev bridge: what a dev server's generated server modules read off the compiler serving them > a dev load of a module that does not read the bridge never looks up its dev server`, `packages/compiler/test/vite-hooks.test.ts > the dev server`

---

## KIT-CONFIG — the Kit options the compiler reads

**What:** The compiler reads `kit.files.routes`, `kit.outDir`, `kit.appDir` and `kit.inlineStyleThreshold` from the app's config (`svelte.config.js` on Kit 2, the `sveltekit()` plugin options on Kit 3), each with Kit's default when unset, and says `kit_config_unreadable` when the config throws as it loads. It reads Kit's `paths.base` and `version.name` (KIT-PUBLIC-ENV's identity) off Kit's own setup plugin in the resolved config's final plugin list (`configResolved`'s `config.plugins`, which holds a plugin another plugin adds too), as Kit resolved them (vite/kit-dirs.ts `kit_identity`), never from a file: Kit 3 has no `svelte.config.js` (it throws `config_file_unsupported` when one exists), and Kit 2's setup plugin holds the same resolved options (under `api.options.kit`). It never takes Vite's `base` for `paths.base`: in a build Kit sets Vite's `base` to `./` (its default `paths.relative`). With no setup plugin in the list, neither is read (`''` and `null`).

**Why:** These are Kit's public options, but their place (Kit 3 moved them) and their defaults are Kit's. A renamed or moved option read with the old name falls back to the default without a word, and the compiler then scans the wrong routes or writes to the wrong dir.

**Do not:** Read a Kit option without a default that matches Kit's, or Kit's dirs from one place only. Read the identity's `paths.base` or `version.name` from anywhere but Kit's resolved setup plugin (Vite's `base`, the user's plugin list, a config file).

**Enforced by:** `packages/compiler/test/canary/kit-build.test.ts > honours files.routes, outDir, appDir and a zero inlineStyleThreshold, as the compiler reads them, and Kit's resolved paths.base and version.name as its identity reads them`, `packages/compiler/test/canary/kit-build.test.ts > reads a set paths.base as Kit's identity, the value Kit defines, not Vite's base`, `packages/compiler/test/kit-dirs.test.ts > Kit's paths.base and version.name: off Kit's own plugin in the resolved plugin list, as Kit resolved them; neither read when no such plugin is in it`, `packages/compiler/test/vite-hooks.test.ts > the identity is made of Kit's paths.base, not Vite's base, which Kit sets to './' in a build: two apps that differ only by paths.base have two identities`, `packages/compiler/test/vite-hooks.test.ts > Kit's setup plugin is read off the resolved plugin list, so one another plugin adds is found: its version.name is read, and nothing is said`, `packages/compiler/test/canary/kit-build.test.ts > inlines the stylesheets under`, `packages/compiler/test/kit-dirs.test.ts > reads both from svelte.config.js and resolves them against the root`, `packages/compiler/test/kit-dirs.test.ts > off Kit's own plugin: Kit 3's options at the top (vite.config only), Kit 2's under`, `packages/compiler/test/kit-dirs.test.ts > Kit's inlineStyleThreshold is read for the region CSS too`

---

## IMAGE-SIGNED-RECIPE — the image endpoint makes only what the app signed, from what it ships

**What:** `@ogygia/image`'s endpoint (`/__ogygia__/i/<sig>/<recipe>`) makes a file only for a recipe
the app signed (`app.sign('image|<recipe path>')`, the plugin's own domain under the region key), of
an original in the build's list (`Originals`: the assets the SSR imports gave), named by a hash of
that original's bytes. The order is fixed: method (GET/HEAD, else 405), then the signature (else a
uniform `deny('sig')` 403), then the strict recipe parse (a tail with `.`/`..` segments, a
backslash or NUL is no recipe), then the list (else 404), then the query (a 308 to the bare URL).
Every refusal is `no-store`; a made file is `immutable`, but one made from a remote URL's bytes (a
`remoteImage()` file, or a card that shows a remote image) is kept for its `remote.maxAge` window,
never `immutable` (`packages/image/test/card-remote-live.test.ts`). The original is re-read and checked
against the id the recipe names: an edited source never answers the old URL with new pixels.

**Why:** A signed URL never expires: it is minted once per recipe and kept by every CDN forever, so
the signature is the whole door. Only the server holds the key; the signer's domain separation
means no region capability or other plugin's signature verifies here, and an image signature
verifies nowhere else.

**No rate limit (on purpose):** unlike the region endpoint (PROBE-THEN-RENDER), a forged flood is a
cheap HMAC check and a 403 with no encode; a replay of harvested URLs is bounded by the store
(each recipe that makes a file is made once), by the memory of failed remote URLs (a remote URL
that failed is answered its remembered status for 30 s, with no fetch, and said once per failing
streak), by the fetch line (16) and the encode queue (`parallel`), each with its 503 past a full
line. Do not "align" it with the region limiter: there is no costly work before the signature to
protect.

**Do not:**

- Sign a recipe whose source is not an asset of this build, or derive a recipe from the request.
- Answer a refused request with anything a cache may keep.
- Read an original at a path built from the request: read it at the URL its import gave
  (`Originals.url`), which is what Kit's `read()` takes.

**Enforced by:** `packages/image/test/server.test.ts > a URL whose recipe was changed after signing is refused, naming why and the key`, `packages/image/test/server.test.ts > a URL with no signature, or a forged one, is refused`, `packages/image/test/server.test.ts > a signed recipe naming an original the app does not ship is not found`, `packages/image/test/server.test.ts > a signed URL asked with any method but GET or HEAD is answered 405`, `packages/image/test/recipe.test.ts > a tail that climbs out of its folder is no recipe`, `packages/image/test/settle-live.test.ts > a signed URL asked with a query string is sent to the bare URL, and nothing is made`, `packages/image/test/server-assets-path.test.ts > with paths.assets set to a CDN, a signed file is made from the original Kit serves there`, `packages/core/test/plugin-signing.test.ts > a v3 region signature does not verify as a plugin signature of any field`, `packages/image/test/remote-request.test.ts > a remote URL that failed is not fetched again for a while: its files answer the remembered status, said once, and it is asked again once the memory ends`, `packages/image/test/card-endpoint.test.ts > a live card whose image the remote host refuses answers the remote's status, not a 500 for the card`

---

## IMAGE-REMOTE-SSRF — every fetch of an image goes through one guard

**What:** `@ogygia/image` fetches an image from another host in four places: a build source
(`import.meta.og.image('https://…')`), a prerendered `remoteImage()`, the endpoint's live
`remoteImage()` file, and an image a share card's markup names. Every one goes through
`fetch_image` (`src/remote-fetch.ts`) under `image({ remote })`: the host must be in `hosts` (each
redirect hop checked again, at most 3), credentials and other schemes are refused, the body is
capped by `maxBytes` (by length and while streaming), the whole chain by `timeout`, and the bytes
must say and start like a raster image. A host taken only by a `*.` entry must resolve to public
addresses only, checked in the connection's own lookup (so DNS rebinding is covered); a host an
entry names itself is trusted wherever it points. A `*.` entry over a public suffix anyone can host
under (`*.co.uk`, `*.github.io`) is refused. With an encoder's own links (`cloudflare()`,
`vercel()`), an unlisted host gets no link at all (the CDN would fetch it), only the endpoint's
URL, which refuses it. A card's engine (satori) never fetches: every address a card's markup names
(any element's `src`, an SVG element's `href` or `xlink:href`, any `url()`, its entities decoded
first; a link's `href` outside an SVG is left out) is read by the card's realm through this guard,
fitted to the card by sharp (refused from its header past the one-frame limit, made smaller past
what the card draws) and handed over as bytes, or the card is refused (`image_card_source`); a
`data:` URL must hold raster bytes (an SVG can name addresses itself). The tree satori is handed is
checked whole right before the draw: an address left in it that is not bytes, a raster `data:` URL
or a `#` reference (an unclosed `url(` included) refuses the card. A remote image is never made
larger than its real size, and no recipe asks for more pixels than one frame may have, whatever
size its URL's owner claims.

**Why:** `remoteImage()` and cards take URLs from CMS or user data. Without one guard, any of those
paths is a server-side request forgery (cloud metadata, intranet hosts) or a memory bomb.

**Do not:**

- Fetch an image anywhere but through `fetch_image` with the app's `RemoteHosts`, its limits and
  the runtime's transport (Node's checks the `*.` rule; a Worker's `fetch` reaches no private
  address).
- Hand a URL to anything that fetches it itself (satori, a CDN link) without checking its host.
- Trust a size a URL's owner states.

**Enforced by:** `packages/image/test/remote-request.test.ts > a host listed only by *. that resolves to a private address is never connected to; one the list names itself is`, `packages/image/test/remote-request.test.ts > past maxBytes is 413, past the timeout 504, an error status or not an image 502, a redirect off the list 404: each kept nowhere, each said`, `packages/image/test/remote-request.test.ts > a small remote image the CMS says is huge is never made larger than it is`, `packages/image/test/remote-image.test.ts > loopback, private, link-local (cloud metadata), shared, reserved and multicast addresses are private; a public one is not`, `packages/image/test/remote.test.ts > redirects are followed, each hop checked, at most 3`, `packages/image/test/remote.test.ts > a *. entry over a public suffix anyone can host under is refused; one over a name below it, or that name itself, is not`, `packages/image/test/remote-image-links.test.ts`, `packages/image/test/card.test.ts > an image a card's markup names at an address the app does not read it from is refused, coded, and never fetched`, `packages/image/test/card.test.ts > an SVG <image>'s href, a mask's url() and a data: SVG in a card are the realm's to read or refuse: satori never calls fetch`, `packages/image/test/card.test.ts > a card's image URLs reach its realm as the markup means them: &amp; in a query, &quot; around a url()`, `packages/image/test/card-images.test.ts > a small file of huge dimensions (a 20000 x 20000 PNG header) is refused, coded, before anything decodes it`, `packages/image/test/card-images.test.ts > an image larger than the card reaches satori fitted to it: covering the card, at most four times its pixels`, `packages/image/test/card-images.test.ts > a style's url( with no closing paren is refused, coded, and satori never calls fetch`

---

## PEER-SIGNED-HOP — a signed request reaches the peer and nowhere else

**What:** Every request federation sends to a peer's fragment, widget or thaw handle leaves through one function, `peer_fetch` (packages/federation/src/hop.ts). It signs the request when the app has a key and sends it with `redirect: 'manual'`, so the redirect's target is never asked. Any redirect fails the hop: a 3xx, an opaque redirect (status 0), and also an answer marked `redirected` or whose URL is on another origin, which a `fetch` the app replaced (a tracing wrapper, a polyfill) can bring back if it drops `redirect`; nothing in such an answer is read. A page read, a post or a widget read says it as `federation_peer_answer_invalid` (naming the peer and the status); a page read or a post answers 502, and a static widget shows its boundary card. A thaw notice that gets one is retried like any refused notice, and once its tries are spent it is said as `federation_thaw_notice_failed`. Only `hop.ts` may call `sign_headers` or write a signed header (`ogygia/one-signed-hop`; `wire.ts` makes and reads them). A peer's document carries its page's own redirect (`location`), so a redirect on the wire is never the peer's answer. The unsigned requests to a peer read no answer a redirect led to either, by the same check (`moved`, hop.ts): a hole's fetch of the peer's region endpoint fails the hole (the fallback stands), and `probePeer` sends with `redirect: 'manual'`, reads a redirect as its status (a 3xx) and a catalog behind one as none, and reads an answer a replaced `fetch` brought back from elsewhere as no answer.

**Why:** A signed request carries a one-use capability and signature and the visitor's claims. Fetch drops only `Authorization` on a cross-origin redirect, so a followed redirect hands all of them to the redirect's target, which can replay the unspent signature to the real peer within `skewMs` and get the visitor's page, or repeat a post (#2367).

**Do not:** Call `net.fetch` with signed headers anywhere but `peer_fetch`. Follow a redirect on a signed hop, or fail it over to the next origin as if there were no answer. Read a document out of a redirect's body.

**Enforced by:** `packages/federation/test/peer-redirect.test.ts > a signed request a peer answers with a redirect to another origin`, `packages/federation/test/peer-code-origins.test.ts > a peer fragment’s runtime origin > not from a redirect: it is never followed, so no answer from another origin is read`, `ogygia/one-signed-hop`, `packages/federation/test/peer-code-origins.test.ts > a peer fragment’s runtime origin > a fetch the app replaced that follows a redirect anyway`, `packages/federation/test/peer-redirect.test.ts > an opaque redirect (status 0, as a browser fetch gives one in manual mode)`, `packages/federation/test/peer-endpoints.test.ts > a region of the peer's own inside its fragment > an answer a replaced fetch brought back from another origin is not the region's: never swapped in`, `packages/federation/test/tools.test.ts > probePeer > a peer that redirects is never followed: its page endpoint reads as the redirect, and it has no catalog`, `packages/federation/test/tools.test.ts > probePeer > an answer a replaced fetch brought back from another origin is not the peer’s`, `internal/checks/attack-surface.test.ts > every place a request is signed with the app key is listed, but not the signer itself`

---

## REGION-DATA — a region page's content crosses into Svelte as data

**What:** A page the region emit bakes, and every `md()` snippet, is read as data. The emit bakes a `.md` page of an app with `markdown.region` on that has no tab group and no element overrides (those pages are read by Svelte), and no island, dynamic extension or instance `<script>` (those take the component path). Its template is serialized into one JSON string (`try_region_emit` in `packages/content/src/markdown/region-emit.ts`) and the page's template is the one tag `{@html __ogygia_region.html}`. Every brace in that string is a character reference, so an author's `{x}` or `{@html …}` shows as written and runs nothing. The compile knows its reader before it renders (`TemplateReader` in `document.ts`): for a page read as data, the highlighter writes each code block's code as markup, and `as_html_tag` (one `{@html}` tag per block, so Svelte compiles a block as one node) is used only for a template Svelte reads. The emit opens no `{@html}` tag, so it never has to tell the highlighter's from an author's.

**Why:** mdsvex 1.x reads `{…}` in a `.md` page as Svelte. When the emit opened every ``{@html `…`}`` it found in the template, it opened the one an author wrote too: the tag ran and its braces vanished, so ``Hi {@html `<b>x</b>`}`` showed a bold `x` where the page had text.

**Do not:** Open, unwrap or match `{@html}` tags in a template read as data. Write a code block as an `{@html}` tag for a page the region emit will serialize.

**Enforced by:** `packages/content/test/markdown.test.ts > an author's {@html} on a page the region emit bakes shows as text and runs nothing, while its code block still renders`, `packages/content/test/render-md.test.ts > an author's {@html} in md() shows as text and runs nothing, while its code block still renders`, `packages/content/test/region-emit.test.ts > JSON-escapes </script> in content so the module script cannot terminate early`

---

## DOM-OWNERSHIP — every region node has one owner

**What:** Every node in a region has one owner (`foreign`, `region`, `page`, `static`, `walk`). Every ogygia DOM writer (drift repair, morph, raw swaps, attribute sync) asks `owner_of()` (`packages/core/src/runtime/ownership.ts`) and obeys one table: a writer never touches a node another owner holds.

**Why:** A third-party widget inside `{@html}`, a lake, or slot content must survive hydration, repair and morph with its node identity kept.

**Enforced by:** `packages/core/test/browser/dom-ownership.test.ts > owner_of: declared foreign, region, slot, static, walk — one precedence`, `packages/core/test/browser/dom-ownership.test.ts > slot content (host-page owned) is never compared or rewritten by the repair`, `apps/palaestra/e2e/dom-ownership.spec.ts > browser: the widget reworks its light DOM, the island wakes, every node stays`

---

## SHARED-STATE-MEMBRANE — caller code never holds a raw object of the shared-state store

**What:** `SharedState` (`packages/federation/src/shared-state.ts`) keeps one page-wide store that islands of several builds read. Only plain data enters it, and caller code only ever holds this state's proxies or fresh copies, never an object the store holds. So the membrane never runs a built-in on stored data where caller code can see it: every Map and Set method is the membrane's own code; `push`, `unshift`, `splice` and `fill` are its own code over own-property defines; a Date, RegExp, typed array, `ArrayBuffer` or `DataView` method, getter or setter runs on a fresh copy, and what it changed is written back and published once (only the names on the module's slot-read allowlist, such as `byteLength` or `getTime`, run on the target, with the result wrapped; a getter or method an engine adds later is not on it, so it runs on a copy); a `URL`, `URLSearchParams`, boxed primitive or Temporal value is refused at every write (`shared_state_not_plain`, through devalue's `tagOf` operation), because no rule yet runs their built-ins off the store; devalue copies a state value through the membrane's own `operations`, so a nested state value is read through captured intrinsics too. Every intrinsic it calls is captured when the module loads and called through the captured `Reflect.apply`; kinds are told apart by captured getters (internal slots), never `instanceof`; its proxy handlers and the descriptors it defines have no prototype.

**Why:** A raw stored object in caller code is a door around the copy rule: a function or a live object written through it lands in the store unchecked and reaches every other build. The engine reads live intrinsics on the receiver it is given (a getter on `Object.prototype`, `Function.prototype.call`, `Symbol.hasInstance`, a RegExp's `exec`, an index setter on `Array.prototype`, `Symbol.species`, a trap a handler inherits), so a built-in run on the raw target hands it to page code that patched one of them after load.

**Known limit:** built-ins that page code patches after ogygia loads still see store data where the membrane does not run the code: devalue builds every value that enters the store (`.current = v`, the seed, an admitted argument) and reads the store for the vanilla door's `get()` copy, with the page's live built-ins. What was patched before the module loaded is captured as it was, and the store itself is reachable through `Symbol.for('ogygia.shared')`: the membrane guards against callers reaching the store by accident, not against hostile page code.

**Do not:** Call a built-in on a raw target, or read `.call`, `Reflect.*`, `Object.*` or a constructor at call time. Use `instanceof` on a stored value. Give a proxy handler or a descriptor `Object.prototype`. Run a native Date, RegExp, typed array, `ArrayBuffer` or `DataView` method or getter on the stored object itself unless the slot-read allowlist names it, or let a getter join that allowlist by default ("every getter"). Admit a `URL`, `URLSearchParams`, boxed primitive or Temporal value without a rule for its built-ins (#2997).

**Enforced by:** `packages/federation/test/property-shared-state-membrane.test.ts > no caller function or returned value is ever a raw stored object, and the store stays plain`, `packages/federation/test/property-shared-state-membrane.test.ts > every method, with every kind of caller function, hands out no raw stored object`, `packages/federation/test/property-shared-state-membrane.test.ts > every operation does to the state what it does to a plain copy, and publishes exactly when the copy changed`, `packages/federation/test/shared-state.test.ts > built-ins page code patches after ogygia loads never receive the raw store`, `packages/federation/test/shared-state.test.ts > a method or getter an engine adds later runs on a copy, never on the stored value`, `packages/federation/test/shared-state.test.ts > URL, URLSearchParams, boxed and Temporal values are refused on every write`

---

## Related docs

- Product vocabulary: the docs glossary (`apps/docs/src/content/docs/08-reference/04-glossary/+doc.svx`)
- Public API: docs site + [`packages/ogygia/README.md`](../../packages/ogygia/README.md)
