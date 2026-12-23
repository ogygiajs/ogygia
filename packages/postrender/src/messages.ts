/**
 * The page store's message codes (§21.2). Each prints its `ogygiajs.dev/e/<code>` link; the
 * wording is printed in dev and while prerendering, the link alone otherwise and at every edge.
 */
import {
	define_messages,
	dev_or_prerender,
	prose,
	type MessagesOf
} from '@ogygia/core/internal/messages';

/** Why a refusal kept a page from the edge (§5.2), one line each: the refusal's message. */
const REFUSALS = {
	per_visitor_vary: 'the render read a per-visitor vary, so the page is one visitor’s',
	vary_conflict: 'two owners claimed the same vary with different values',
	credentials: 'the request carried credentials and the route keeps pages without them',
	app_cache_control: 'the app set its own cache-control on the answer',
	set_cookie: 'the answer sets a cookie no owner owns',
	status: 'the status is not one a page is kept with (200, 301, 308)',
	not_html: 'the answer is not HTML',
	cut: 'the render was cut short',
	streamed: 'the page streamed, so this first answer left before its reads ended',
	stream_left: 'the visitor left before the stream ended',
	stream_card: 'a streamed part settled into a fallback card',
	csp_nonce: 'the page carries a CSP nonce, which must differ per answer',
	stale_flight: 'the render’s flight was overtaken by a newer one',
	evict_out: 'an evict reached the page while it rendered',
	store_failed: 'the backend refused the write',
	too_large: 'the page is larger than the backend keeps',
	tags_over_budget: 'a tag an evict needs does not fit the edge’s tag budget',
	late_vary: 'a vary was read after the answer began',
	personal: 'an owner persisted state on this answer',
	key_not_covered: 'the edge’s key does not cover a vary the render read',
	edge_unproven: 'the request carried og-key without the edge proof',
	changes_now: 'the page changes now (`changesAt` is in the past)',
	session_capability: 'the render read a session capability',
	edge_unchecked: 'the edge target’s configuration check has not passed',
	strip_conflict: 'the edge strips a query parameter the app lists',
	remote_error: 'the remote function answered with an error',
	stream_kit_unreplayable: 'Kit streamed data that cannot be replayed from a stored copy'
} as const;

export type RefusalCode = keyof typeof REFUSALS;

/** What each refusal means for the page and what to do about it: its `/e/` page. */
const REFUSAL_FIXES: { readonly [C in RefusalCode]: string } = {
	per_visitor_vary:
		'The render read something only this visitor has: the signed-in user, an unlisted cookie, an `authorization` header. The trace and the header name it in `vary`.\nList a cookie or header in `ogygia.handle({ vary })` to keep one copy per value, move the personal part into a server island, or accept that the page is rendered per visitor.',
	vary_conflict:
		'The varies the render read disagree with the walk the request was opened under: a vary read in another order, or a value that changed during the render.\nRead the varies a page branches on first, in a fixed order, before anything depends on them.',
	credentials:
		"The request carried credentials (an `authorization` header, or a cookie no owner owns and the app neither lists nor marks inert), and the route keeps pages only from requests without them. A stored copy is still served to such a request; its render is never stored.\nSet `keep: 'with-credentials'` on the route when its render never depends on them, or list the cookie in `vary.inert`. Test with `curl` or a private window: a browser sends cookies.",
	app_cache_control:
		'The app set `private` or `no-store` on this answer, and the app has the last word.\nRemove the header if the page is the same for everyone who would get it.',
	set_cookie:
		'The answer sets a cookie, and a copy kept for others would set it for them too.\nSet the cookie on another request (an endpoint, a form action), or persist the state through a vary owner, which writes it at the answer without making the page personal.',
	status:
		'Only a 200, or a 301 or 308 with a `location`, is kept. A 404 or 410 evicts the page instead; any other status is sent and not kept.',
	not_html:
		"The answer's content type is not the form's own: `text/html` for a document, a hole or a router answer, `application/json` for Kit data and remote calls.",
	cut: 'The render did not finish whole: it threw, timed out or was stopped. It went to its visitor and is never kept for another.\nFix what cut it; the trace names the cut.',
	streamed:
		"The page streamed: its headers left before its reads ended, so this first answer can't be granted to anyone else. Its bytes are still kept once the stream closes whole, and the next request is served the stored copy.\nNothing to do.",
	stream_left:
		'The visitor left before the stream closed, so the render stopped and there are no settled bytes to keep.\nNothing to do: the next streamed miss tries again.',
	stream_card:
		'A late part of the stream failed and sent its error card, and a page with an error card is never kept.\nFix the part that failed.',
	csp_nonce:
		"The answer carries a CSP nonce, which must differ for every answer, so a kept copy would hand one visitor's nonce to all.\nUse Kit's `csp.mode: 'hash'`.",
	stale_flight:
		"An evict ended the render's flight while it rendered, so its bytes may show what the evict removed.\nNothing to do: the requests waiting on it render again, together, and that render is stored.",
	evict_out:
		'An evict of this page was under way when the write would have started.\nNothing to do: the next request renders and stores the page.',
	store_failed:
		"The backend refused or threw on the write, so nothing was kept. Reads that fail are misses, so pages still render.\nSee the backend's own message, `postrender_store_failed`, said with the error.",
	too_large:
		"The page is larger than the backend's largest value (`caps.maxValueBytes`).\nMake the page smaller, or use a backend that keeps larger values.",
	tags_over_budget:
		"A tag an evict must reach (the page's resource, its build, the app, a vary) does not fit the smallest tag budget across the edges. The page is kept at origin and is private at the edge, so no edge copy could outlive an evict.\nRead fewer keyed varies on the page, or move them into a server island.",
	late_vary:
		'A keyed vary was read after the public headers had left, so the answer could not be keyed on it.\nRead it before the stream starts, in the load.',
	personal:
		"A vary owner persisted state on this answer (a recorded assignment, a minted browser id). An answer that sets state is one visitor's. The trace's `persisted` names the owner and why.\nNothing to do for a first visit: the next answer, which persists nothing, is kept.",
	key_not_covered:
		"The `og-key` the edge forwarded does not name a keyed vary the render read, or names another value or program hash than origin's; `vary` names it. The page is kept at origin and is private at the edge.\nExpected for a moment during a deploy that changed a vary's program. Otherwise the edge half is out of date: deploy it again.",
	edge_unproven:
		'The request carried `og-key` on a connection the edge proof did not prove, so the key is ignored and the answer is private.\nRoute the request through the CDN, and check that the CDN presents the client certificate whose pin is in `edgeOrigin`.',
	changes_now:
		'Something the page read changes on its own at this moment (a `changesAt`, such as a scheduled flag), so no copy could live a second.\nNothing to do: the change is at hand, and the next request is kept.',
	session_capability:
		"The server island's URL is sealed to the visitor's session, so its answer is that visitor's alone.\nNothing to do.",
	edge_unchecked:
		"The edge target's configuration check has not passed yet, so the page is kept at origin and is private at that CDN.\nSee the check's own message for what it found.",
	strip_conflict:
		"The edge strips a query parameter the app lists in `vary.query`, so it would key `/list` for `/list?page=2`. The page is kept at origin and is private at the edge.\nTake the parameter out of the edge's `strip` list.",
	remote_error:
		'The remote `query` failed: Kit answers that with status 200 and an error body, which is read and never kept.\nNothing to do: the next call runs the function again.',
	stream_kit_unreplayable:
		"A `load` returned a promise it did not await, and Kit's own streaming baked one settle's resolve scripts into the bytes, which a stored copy can't replay for others.\nAwait the promise in the `load`, or move the slow part into a streamed region."
};

/** The errors: `throw new OgygiaError(code, args)`. */
export const POSTRENDER_ERRORS = {
	postrender_edge_origin_open: {
		text: (): string => prose`
			postrender({ edges }): no edge proof — pass \`edgeOrigin: mtls({ pins, via })\` with the
			certificate pins your CDNs present.
		`,
		details: (): string => prose`
			An edge target makes origin answer requests from that CDN with copies it may share. Origin
			may do that only for requests it knows came through the CDN's edge half, which the CDN's
			client certificate proves (mutual TLS). Without \`edgeOrigin\`, anyone could send the edge's
			headers straight to origin. Pass \`edgeOrigin\` with at least one pin.
		`
	},
	postrender_edges_without_shared_store: {
		text: (): string => prose`
			postrender({ edges }): the backend is not shared — an evict in one process would leave the
			others serving the old page to the edge.
		`,
		details: (): string => prose`
			With edges in front, every origin process must see an evict. Use a shared backend
			(\`valkey\`, \`upstash\`, \`cloudflareKv\`), or a \`tiered\` backend whose per-process tiers
			expire within \`cutTtl\`, with a \`bus\`.
		`
	},
	postrender_kvs_needs_shared_lease: {
		text: (a: { target: string }): string =>
			`${a.target}: the publish lease store must be shared and atomic (caps.shared and caps.atomicCompare)`,
		details: (): string => prose`
			The CloudFront target publishes nodes to its KeyValueStore under one lease, kept in the
			lease store's metadata side. A lease that is not shared, or not taken atomically, lets many
			processes publish at once and retry against each other. Pass a store such as
			\`valkey(client)\` that every region's app shares.
		`
	},
	postrender_route_config_invalid: {
		text: (a: { route: string; why: string }): string =>
			`route ${a.route}: its postrender config is invalid — ${a.why}`,
		details: (): string => prose`
			A route's \`postrender\` export must be \`{ keep, fresh, forms }\` with the types the docs
			list. In dev this throws; in production it is said and the route keeps nothing.
		`
	},
	postrender_backend_caps_invalid: {
		text: (a: { backend: string; why: string }): string =>
			`backend ${a.backend}: its caps cannot be right — ${a.why}`,
		details: (): string => prose`
			A backend's \`caps\` tell the store what it may rely on: an atomic compare, how long a
			write may stay unseen (\`lagMs\`), the longest key. A strong backend lags 0 ms; an
			eventual one names its bound. Fix the backend's \`caps\`.
		`
	},
	postrender_edge_caps_invalid: {
		text: (a: { target: string; why: string }): string =>
			`edge ${a.target}: its caps cannot be right — ${a.why}`,
		details: (): string => prose`
			An edge target's \`caps\` tell the page store how many tags an object takes, how fast it
			purges, and how long a fill may still land after a purge (\`maxFillMs\`). Each must be a
			positive bound. Fix the target's \`caps\`.
		`
	},
	postrender_name_invalid: {
		text: (a: { name: string }): string =>
			`postrender({ name: ${JSON.stringify(a.name)} }): the name must fit the edge tag alphabet`,
		details: (): string => prose`
			The name is part of tags (\`og.o.<name>\`), the bus channel and KVS keys. Use lower-case
			letters, digits, \`.\`, \`_\`, \`~\` and \`-\`, at most 123 characters.
		`
	},
	postrender_not_wired: {
		text: (): string => 'the page store was used before ogygia.handle({ postrender }) started it',
		details: (): string => prose`
			\`evict\`, \`warm\` and \`explain\` run over the store the handle opens. Pass the store to
			\`ogygia.handle({ postrender: store })\` in \`src/hooks.server.ts\`: a call before that handle is made throws this.
		`
	},
	postrender_cloudfront_too_large: {
		text: (a: { bytes: number; parts: string }): string =>
			`cloudfrontFunction(): the generated function is ${a.bytes} bytes, over CloudFront's 10 KB (largest: ${a.parts})`,
		details: (): string => prose`
			A CloudFront Function's code is at most 10 KB. The generator names its largest parts: the
			interpreters (\`programs\`, \`entries\`) and the route matcher (\`routes\`). Pass fewer
			interpreters, or fewer route ids.
		`
	}
};

const OWN_WARNINGS = {
	postrender_store_failed: {
		text: (a: { backend: string; op: string }): string =>
			`backend ${a.backend}: ${a.op} failed — a read is a miss, a write keeps nothing`,
		details: (): string => prose`
			A backend call failed. Reads that fail are misses, so pages render; writes that fail keep
			nothing. It is said once per streak of failures, with the error beside it.
		`
	},
	postrender_evict_failed: {
		text: (a: { what: string }): string => `evict ${a.what} failed at origin`,
		details: (): string => prose`
			The backend did not evict after its retries, so copies at origin may stay until their
			\`ttl\` ends. The edges were still purged and the peers still told; \`evict()\` lists the
			failure in \`failed\`, with the error beside this message.

			Check the backend's health, then run the same evict again: an evict is safe to repeat.
		`
	},
	postrender_purge_failed: {
		text: (a: { target: string; tags: string }): string =>
			`edge ${a.target}: purge of ${a.tags} given up after its retries`,
		details: (): string => prose`
			The CDN's purge API failed for every retry of \`PURGE_POLICY\`. Copies under these tags may
			stay until their lifetime ends. Check the target's credentials and the CDN's status.
		`
	},
	postrender_prefix_purge_partial: {
		text: (a: { target: string; prefix: string }): string =>
			`edge ${a.target}: ${a.prefix} is deeper than its prefix tags; only the pages origin held were purged`,
		details: (): string => prose`
			Prefix tags go \`PREFIX_TAG_DEPTH\` segments deep. A deeper prefix on a CDN with no prefix
			purge is purged by the resource tags of the pages origin still held; a copy whose origin
			entry already expired stays until its lifetime ends.
		`
	},
	postrender_publish_failed: {
		text: (a: { target: string }): string => `edge ${a.target}: node publication failed`,
		details: (): string => prose`
			Publishing nodes to the KeyValueStore failed after its retries. Pages whose nodes are not
			published are private at the edge and served from origin.
		`
	},
	postrender_kvs_full: {
		text: (a: { target: string }): string =>
			`edge ${a.target}: the KeyValueStore is near its 5 MB limit — node puts stopped`,
		details: (): string => prose`
			Puts stop at 5 MB less \`KVS_HEADROOM_BYTES\`. Deletes and the build pointer still go. Pages
			without a published node are private at CloudFront.
		`
	},
	postrender_node_too_large: {
		text: (a: { target: string; resource: string }): string =>
			`edge ${a.target}: a node of ${a.resource} is over the KeyValueStore's limits and is not published`,
		details: (): string => prose`
			A KVS key is at most 512 bytes and a value at most 1 KB. A larger node is not published, so
			the edge stops there and the page is private at CloudFront.
		`
	},
	postrender_edge_unproven: {
		text: (): string => 'a request carried og-key without the edge proof; it was refused',
		details: (): string => prose`
			Origin reads \`og-key\` only on connections the edge's client certificate proves. A request
			without the proof is answered as a plain request, private.
		`
	},
	postrender_edge_pin_unused: {
		text: (a: { pin: string }): string => `edgeOrigin pin ${a.pin} matches no CDN's certificate`,
		details: (): string => prose`
			No edge target's check found a certificate with this SHA-256. Remove the pin, or fix the CDN.
			The test certificate's pin is never right in production.
		`
	},
	postrender_edge_cert_expiring: {
		text: (a: { pin: string; days: number }): string =>
			`edge certificate ${a.pin} expires in ${a.days} days`,
		details: (): string => prose`
			A certificate a CDN presents to origin, whose pin is in \`edgeOrigin\`, expires soon. When
			it does, the CDN's connections stop proving the edge, and every keyed page turns private
			there.

			Issue the new certificate, add its pin to \`edgeOrigin.pins\` beside the old one and deploy,
			then switch the CDN to it, then remove the old pin.
		`
	},
	postrender_cloudflare_config_unsafe: {
		text: (a: { field: string }): string => `cloudflare: ${a.field} is unsafe for the page store`,
		details: (): string => prose`
			The zone's configuration lets a request reach origin without the Worker, or keeps copies
			the Worker does not own. Grants to this target stay refused until it is fixed.
		`
	},
	postrender_log_config_unsafe: {
		text: (a: { target: string; field: string }): string =>
			`edge ${a.target}: log configuration ${a.field} is unsafe`,
		details: (): string => prose`
			Views at the edge are counted from the CDN's log stream, so it must carry a record for
			every request (100% sampling), and it must not log cookies or request headers, which would
			put visitors' sessions in your logs.

			Fix the field the message names in the CDN's log configuration.
		`
	},
	postrender_view_log_gap: {
		text: (a: { target: string; ratio: number }): string =>
			`edge ${a.target}: only ${a.ratio} of origin's misses had a log record`,
		details: (): string => prose`
			Every miss the edge forwards carries the id of the log record it wrote, and origin
			remembers those ids for 15 minutes. Fewer than 99% of them arrived through \`views()\`, so
			the log stream is losing records, and views at the edge, and experiments counted from
			them, are under-counted.

			Check the log stream's sampling (it must be 100%), its delivery to your endpoint, and that
			every batch reaches \`store.views()\`.
		`
	},
	postrender_id_mismatch: {
		text: (a: { want: string; got: string }): string =>
			`a stored leaf answers ${a.got}, not ${a.want}; read as a miss`,
		details: (): string => prose`
			Backend keys hash resource ids, so a leaf carries its full id and a read whose id differs is
			a miss.
		`
	},
	postrender_remote_unbound: {
		text: (a: { fn: string }): string =>
			`the remote policy for ${a.fn} names a function with no remote id: its answers are not kept`,
		details: (): string => prose`
			A remote policy names the server-side remote \`query\` itself, imported from its
			\`.remote\` module. Kit gives the function its id when it loads the module; a function that
			still has none when a remote call arrives is not a remote \`query\` Kit serves (a wrapper,
			a copy, or a function from another module), and nothing it answers is kept. Pass the
			function the \`.remote\` module exports.
		`
	},
	postrender_snapshot_capped: {
		text: (a: { max: number }): string => `the warm snapshot kept its first ${a.max} leaves`,
		details: (): string => prose`
			A deploy writes down the previous build's pages for \`warm({ from: 'previous-build' })\`,
			at most \`SNAPSHOT_MAX_LEAVES\` of them. The rest are not rendered ahead; their first
			request renders them as usual.
		`
	},
	postrender_name_clash: {
		text: (a: { name: string }): string => `two apps share the page store name ${a.name}`,
		details: (): string => prose`
			The name scopes an app's tags (\`evict('all')\` purges \`og.o.<name>\`), its bus channel and
			its KeyValueStore keys. Two apps with one name that share a CDN zone, a bus or a backend
			evict each other's pages.

			Give each app its own \`postrender({ name })\`.
		`
	},
	postrender_say_saturated: {
		text: (): string => 'the page store said too many distinct messages; further ones are dropped',
		details: (): string => prose`
			At most \`SAY_MAX\` distinct messages are said, so a flood of distinct keys cannot grow
			memory without bound.
		`
	},
	postrender_target_unverified: {
		text: (a: { target: string }): string =>
			`edge ${a.target}: not verified on the real platform; no grant goes to it`,
		details: (): string => prose`
			This target's vendor facts have not passed the release checklist, so its check refuses and
			pages stay private at it.
		`
	},
	postrender_edge_disagrees: {
		text: (a: { route: string; vary: string }): string =>
			`route ${a.route}: the edge's value for ${a.vary} differs from origin's`,
		details: (): string => prose`
			An edge computed a vary differently from origin (an old program, a source mismatch). The
			answer was private. It is said once per route and vary.
		`
	},
	postrender_edge_key_ignored: {
		text: (a: { target: string }): string =>
			`edge ${a.target}: served a copy granted under another key — the CDN does not key on og-key`,
		details: (): string => prose`
			The copy's \`og-key-granted\` differs from the request's key, so the CDN's cache key misses
			\`og-key\`. The copy was served no-store. Fix the CDN's cache key.
		`
	},
	postrender_strip_conflict: {
		text: (a: { params: string }): string =>
			`the edge strips ${a.params}, which the app lists in vary.query; those requests are not granted`,
		details: (): string => prose`
			The edge would key \`/list\` for \`/list?page=2\`. Take the parameter out of the edge's
			\`strip\` list.
		`
	},
	postrender_edge_failed: {
		text: (): string => 'the edge half failed after the answer; the visitor was not affected',
		details: (): string => prose`
			Work after the response (the puts, the trace) threw. It is in the invocation's exceptions;
			a skipped put costs a later miss, never a wrong copy.
		`
	},
	postrender_edge_cache_unavailable: {
		text: (): string =>
			'the Cache API is unavailable here (workers.dev); nothing is kept at the edge',
		details: (): string => prose`
			Cloudflare's Cache API does not work on \`workers.dev\`. Deploy the Worker on a route or a
			custom domain.
		`
	},
	postrender_cloudfront_config_unsafe: {
		text: (a: { field: string }): string =>
			`cloudfront: ${a.field} is unsafe for the page store; grants stay refused`,
		details: (): string => prose`
			The distribution check found a setting that would let CloudFront keep or serve a copy the
			page store cannot reach: MinTTL above 0, a cache policy without \`og-key\` or with cookies,
			origin mTLS off or with an unpinned certificate, a behaviour without the functions, a log
			configuration that samples less than all or logs cookies, or no response completion timeout.
		`
	},
	postrender_cloudfront_config_unchecked: {
		text: (a: { why: string }): string =>
			`cloudfront: the distribution check could not run (${a.why})`,
		details: (): string => prose`
			The check reads the distribution through the API with the target's credentials, and it
			could not: a permission is missing, or the API did not answer. Grants to CloudFront stay
			refused, and pages stay private there, until a check passes.

			The role needs \`cloudfront:GetDistributionConfig\`, \`cloudfront:GetCachePolicy\`,
			\`cloudfront:GetRealtimeLogConfig\` and \`acm:GetCertificate\` (in us-east-1).
		`
	},
	postrender_tags_over_budget: {
		text: (a: { route: string }): string =>
			`route ${a.route}: a required tag does not fit the edge's tag budget; the page is kept at origin only`,
		details: (): string => prose`
			An evict, a deploy, \`'all'\` and a kill switch must reach every copy, so their tags are
			never dropped. When they do not fit, the edge grant is refused.
		`
	},
	postrender_observe_failed: {
		text: (): string => 'observe() threw; traces keep going',
		details: (): string => prose`
			The \`observe\` callback threw. Traces are delivered after the answer, so no visitor saw
			it, and later traces still go to the callback. It is said once per streak, with the
			error.
		`
	},
	postrender_memory_tier_without_bus: {
		text: (): string =>
			'a memory tier without a bus: evicts in one process do not reach the others',
		details: (): string => prose`
			An evict reaches the shared tier at once, but another process's memory tier only through
			a bus. Without one, every other process keeps serving an evicted page for as long as its
			memory tier keeps it.

			Pass \`bus\` (such as \`valkeyBus(client, { name })\`), or drop the memory tier.
		`
	},
	postrender_vary_conflict: {
		text: (a: { vary: string }): string => `two owners claim the vary ${a.vary}`,
		details: (): string => prose`
			Each vary has one owner, which alone computes its value. Two owners claimed this one, so
			neither value can be trusted, and the answer was not kept.

			Give the owners different prefixes, or list only one of them in \`vary.owners\`.
		`
	}
};

type RefusalTable = {
	[C in RefusalCode as `postrender_refused_${C}`]: {
		text: (a: { route: string }) => string;
		details: () => string;
	};
};

/** One refusal message per `RefusalCode` (R: in the trace and the dev header). */
const REFUSAL_WARNINGS: RefusalTable = Object.fromEntries(
	Object.entries(REFUSALS).map(([code, why]) => [
		`postrender_refused_${code}`,
		{
			text: (a: { route: string }): string => `route ${a.route}: not kept — ${why}`,
			details: (): string =>
				`The page store did not keep this answer: ${why}.\n${REFUSAL_FIXES[code as RefusalCode]}`
		}
	])
) as RefusalTable;

/** The warnings: `warn(code, args, ...rest)`. */
export const POSTRENDER_WARNINGS: typeof OWN_WARNINGS & RefusalTable = {
	...OWN_WARNINGS,
	...REFUSAL_WARNINGS
};

type Own = MessagesOf<typeof POSTRENDER_ERRORS, typeof POSTRENDER_WARNINGS>;
// @why plain Node and edge runtimes have no `import.meta.env`, so it is read with `?.`
const own: Own = /* @__PURE__ */ define_messages(
	import.meta.env?.DEV || import.meta.env?.SSR ? POSTRENDER_ERRORS : null,
	import.meta.env?.DEV || import.meta.env?.SSR ? POSTRENDER_WARNINGS : null,
	dev_or_prerender
);
/** `throw new OgygiaError(code, args)`; `warn(code, args, ...rest)` logs; `line(code, args)` is
 *  the line as a string. */
export const OgygiaError: Own['OgygiaError'] = own.OgygiaError;
export const warn: Own['warn'] = own.warn;
export const line: Own['line'] = own.line;
