/**
 * EVERY MESSAGE OGYGIA'S SERVER PRINTS — the handle, the islands endpoint, region capabilities, the
 * page a render outside Kit reads: their code, their wording, what to do about them. Same calls as
 * the runtime's (./core.ts): the wording and the code's page in dev and while prerendering; a
 * production server prints the page's link alone.
 *
 *   throw new OgygiaError('handle_secret_too_short', { min });
 *   warn('endpoint_bad_signature', { id });
 */
import { define_messages, dev_or_prerender, type MessagesOf } from '../contract/messages.ts';
import { prose } from '../contract/prose.ts';

const SECRET_FIX =
	'Set a stable `OGYGIA_SECRET` in the server environment, or pass one to `handle({ secret })`.';

/** The errors: `throw new OgygiaError(code, args)`, or `console.error(new OgygiaError(…))`. */
export const SERVER_ERRORS = {
	vary_owner_twice: {
		text: (a: { prefix: string; other: string; what: 'prefix' | 'cookie' }): string =>
			a.what === 'prefix'
				? `two vary owners claim overlapping prefixes, \`${a.prefix}\` and \`${a.other}\`.`
				: `two vary owners both own the cookie \`${a.prefix}\` (\`${a.other}\`).`,
		details: (): string => prose`
			Every vary has one owner, found by its name's prefix, and every cookie an owner keeps is
			that owner's alone: \`ogygia.handle({ vary: { owners } })\` refuses two owners whose
			prefixes overlap (one starts with the other), or two that both list one cookie. Two
			flags instances with one \`id\` do this: give one instance another \`id\`. Core's own
			owners are \`cookie:\`, \`header:\`, \`visitor:\` and \`browser:\`.
		`
	},
	vary_owner_unknown: {
		text: (a: { prefix: string }): string =>
			`\`vary.owners\` lists \`${a.prefix}\`, which is not a vary owner handle.`,
		details: (): string => prose`
			\`ogygia.handle({ vary: { owners } })\` takes the handles plugins make with
			\`ownerHandle(owner)\` (a flags instance's \`flags.owner\`). An object written by hand,
			or one copied, names no owner: pass the plugin's own value.
		`
	},
	plugin_capability_message: {
		text: (a: { name: string }): string =>
			`the \`${a.name}\` plugin signed or checked a capability message with its plain \`sign\` / \`verify\`.`,
		details: (): string => prose`
			A message that starts \`cap|\` is a signed hole's, and a signed hole is opened only through
			\`app.capability.open\`: it charges the visitor's rate budgets in order (the probe before
			the signature, the render after), as a region hole does. Mint with \`app.capability.mint\`
			and open with \`app.capability.open\`, or sign a message that does not start \`cap|\`.
		`
	},
	remote_arg_not_data: {
		text: (a: { kind: string }): string => prose`
			a remote function's argument carried an ogygia ${a.kind} value. Arguments sent from the
			browser must be plain data.
		`,
		details: (): string => prose`
			A remote function was called from the browser with an argument that holds an ogygia value:
			a region, a snippet, a function, a wired class instance, a store or a derived store. The
			server refuses it with a 400 and runs nothing. Those values travel from the server to the
			browser only.

			Send the plain data the server needs instead (an id, the props, a slug), and build the
			value on the server from it.
		`
	},
	region_program_unbuilt: {
		text: (a: { entry: string; program: 'hole' | 'lake' | 'live' }): string => prose`
			region ${a.entry} needs the ${a.program} program, which this build left out: the server
			rendered its waiting UI in its place.
		`,
		details: (): string => prose`
			The build reads the app's regions and ships only the programs they need, on the server
			and in the browser alike: a deferred region's render and fetch (the hole program), a
			lake's (the lake program), a held region's updates (the live program). The server was
			asked to render a region that needs one, and the build saw none that did, so the page's
			runtime could not revive it. The page still renders: the region shows its waiting UI (a
			deferred region's fallback, a held region's placeholder or children; a lake shows
			nothing) as plain HTML, and nothing loads or updates it. A region the build never read (a
			package that does not declare its regions) does this; else it is an ogygia bug: please
			report it with the page that shows it.
		`
	},
	region_not_baked: {
		text: (): string => 'a region a streamed page yielded did not bake to html',
		details: (): string => prose`
			A streamed page (\`page(async function* …)\`) yielded a region that resolved without its
			html: its component's import is not marked, so it has no identity and no client leg. Mark
			the import (\`with { region: 'raw' }\`, or a wake). The slot shows this code in place of
			the part.
		`
	},
	stream_yield_invalid: {
		text: (): string =>
			'a streamed page yielded something that is neither a region nor an html string',
		details: (): string => prose`
			A streamed page (\`page(async function* …)\`) yields regions (\`region(C, props)\`,
			\`htmlRegion(html)\`) or html strings, and anything that resolves to one. The slot shows
			this code in place of the part.
		`
	},
	cookie_after_answer: {
		text: (a: { name: string }): string =>
			`cookie ${a.name} was set after the response went out, so it cannot reach the browser`,
		details: (): string => prose`
			A cookie was set or deleted after the response that would carry it had left: in a late
			region's promise, in a streamed page after its first part, or in a hook after
			\`resolve()\` came back. Kit refuses the same with its own error. Set the cookie in a load
			or an action, before the page goes out.
		`
	},
	browser_only_on_server: {
		text: (a: { what: string }): string =>
			`the server was asked to ${a.what}, which only a browser does.`,
		details: (): string => prose`
			A region snippet does some of its work in the browser alone: it loads its island's entry,
			and takes the server's html range marks out before it hydrates. The server renders the
			snippet's HTML and does neither. Something ran that browser work during a server render;
			it is an ogygia bug: please report it with the page that shows it.
		`
	},
	region_endpoint_unbuilt: {
		text: (): string => prose`
			the islands endpoint was asked for a region, but this build has no region that streams
			HTML: it answers 404.
		`,
		details: (): string => prose`
			The build reads the app's regions and leaves the islands endpoint out of the server when
			none of them fetches HTML from it (no deferred region, no lake, no held region). A page
			from an earlier build that had one, still open or cached, asks for it; so does a request
			made by hand. Reload the page to get this build's.
		`
	},
	handle_secret_too_short: {
		text: (a: { min: number }): string =>
			`handle({ secret }) is too short for production (need ≥${a.min} UTF-8 bytes).`,
		details: (): string => prose`
			A production build signs region capabilities with the secret passed to
			\`handle({ secret })\`, and a short one can be guessed. Use a random secret at least as long
			as the message says, from the server's environment.
		`
	},
	handle_transform_moved: {
		text: (): string => prose`
			handle({ transform }) moved to @ogygia/rewrite: list rewrite() beside ogygia() in
			vite.config, and put rewrite({ page: transform }) before ogygia.handle() in sequence().
		`,
		details: (): string => prose`
			An app's own pass over the HTML ogygia sends (a web-component server render, say) is the
			\`@ogygia/rewrite\` package now, so apps without one ship none of its support.

			In vite.config, list \`rewrite()\` (from \`@ogygia/rewrite/vite\`) beside \`ogygia()\`. In
			hooks.server.ts, \`import { rewrite } from '@ogygia/rewrite'\` and export
			\`sequence(rewrite({ page: transform }), ogygia.handle())\`. A render of custom elements
			does better as \`rewrite({ match, render })\`: only the matched elements go to it, chunk by
			chunk as the page streams.
		`
	},
	secret_conflict: {
		text: (a: { key: string; decided: string; from: string }): string => prose`
			handle({ secret }) names key ${a.key}, but this server already signs with key ${a.decided}
			(from ${a.from}). The first key stays: pass one secret, before anything renders.
		`,
		details: (): string => prose`
			The server decides its signing key once, the first time it mints or verifies a region
			capability. A second, different secret arrived after that, and is ignored: every
			capability keeps verifying with the first key.

			Pass one secret, to the one \`handle()\`, before anything renders.
		`
	},
	islands_endpoint_conflict: {
		text: (a: { endpoint: string; was: string }): string => prose`
			handle({ endpoint }) names ${a.endpoint}, but this server already answers holes on
			${a.was}. ${a.was} stays: pass one endpoint, to the one \`handle()\`.
		`,
		details: (): string => prose`
			A server has one islands endpoint: the path the handle answers holes on, and the path
			every capability is minted for. It is decided once, by the first \`handle()\` (or the
			first render, when none named one), and never moves: pages already minted and the handle
			that answers them must name the same path. A later \`handle()\` named another one, so
			its endpoint is not used. Two copies of ogygia in one server, or two \`handle()\` calls,
			are the usual cause; one with no \`endpoint\` names the default, \`/__ogygia__\`.

			Pass one \`endpoint\`, to the one \`handle()\`. Thrown in dev; in production it is said
			and the first path stays.
		`
	},
	secret_missing_at_runtime: {
		text: (): string => prose`
			OGYGIA_SECRET was set when this app was built but is not set where it runs: region
			capabilities are signed with this build's random key, so every hole minted by another
			deployment (another backend behind the same CDN, the previous deploy) is refused (403,
			x-ogygia-deny: foreign-key). Set OGYGIA_SECRET in the server's runtime environment, or pass
			it to handle({ secret }) (e.g. from $env/static/private).
		`,
		details: (): string => prose`
			The build saw \`OGYGIA_SECRET\` but the running server does not, so it signs with a random
			key of its own. A page from another deployment carries capabilities signed with another
			key, and the islands endpoint refuses them (\`x-ogygia-deny: foreign-key\`).

			${SECRET_FIX}
		`
	},
	hole_props_too_large: {
		text: (a: { entry: string; length: number; max: number }): string => prose`
			server island "${a.entry}": props payload is ${a.length} b64 chars (max ${a.max}). Shrink
			what you pass into the deferred region — the handle would reject this capability anyway.
		`,
		details: (): string => prose`
			A deferred region's props travel inside its signed address, so they have a size limit.
			Pass less: an id the region looks up on the server instead of the record itself.
		`
	},

	island_deps_handoff_missing: {
		text: (a: { kind: string; tried: string; error: string }): string => prose`
			the client build's handoff (og-region-deps.json) is ${a.kind}${a.error ? ` (${a.error})` : ''}:
			server-rendered regions go out without their CSS and preloads. Tried: ${a.tried}.
		`,
		details: (): string => prose`
			The client build writes a handoff the server reads as it renders: each island's CSS
			and code chunks, and what each reads of the page. It is inlined into the server bundle
			when the build can, and otherwise read from \`og-region-deps.json\` beside the server
			output. This server found none (\`missing\`), or found one that did not read or parse
			(\`unreadable\`). Until it has one, a hole renders unstyled, no island code is preloaded
			and every page ships its whole seed.

			A missing file usually means the deploy dropped it: ship the server output whole, or
			let the build inline it (an adapter whose file tracing drops runtime reads needs the
			inlined copy). An unreadable one is tried again on the next request.
		`
	}
};

/** The warnings: `warn(code, args, ...rest)`. */
export const SERVER_WARNINGS = {
	view_record_lost: {
		text: (a: { lost: number }): string =>
			`the CDN dropped ${a.lost} edge log record${a.lost === 1 ? '' : 's'}, so ${a.lost === 1 ? 'that view was' : 'those views were'} not counted.`,
		details: (): string => prose`
			Edge hits are counted from the CDN's logs. The page store's receiver found fewer hole
			records than the page record said its edge wrote (a CDN log budget, shared by a page and
			its holes), or a hole record whose page record never came. Those views are lost, not zero:
			bound what the edge logs (fewer edge-assembled holes on the page, shorter records), or
			accept the undercount. Said once per run of deliveries that lost records.
		`
	},
	view_record_truncated: {
		text: (a: { path: string }): string =>
			`an edge log record for ${a.path} needed \`og-a\` and cut it to fit, so its view was not counted.`,
		details: (): string => prose`
			The edge dropped the visitor's \`og-a\` from its log record (\`t=1\`) to fit the CDN's record
			size, and the page's varies need it to be recomputed. Keep fewer recorded entries on this
			page so \`og-a\` fits the CDN's log record, or accept that its edge views are lost. Said once
			per run of such records.
		`
	},
	view_key_mismatch: {
		text: (a: { path: string; gone: string }): string =>
			a.gone === ''
				? `an edge log record for ${a.path} names other varies than origin's store does for it.`
				: `an edge log record for ${a.path} names varies no vary owner has now: ${a.gone}.`,
		details: (): string => prose`
			The record's \`og-key\` names the varies of the copy the edge served. After a deploy that
			changed the page's tree, copies keyed on the old tree are served until they expire, so this
			is expected for a while; otherwise the edge and origin disagree. Only the varies origin
			recomputes equal are counted. Said once per run of such records.
		`
	},
	view_unwalkable: {
		text: (a: { path: string }): string =>
			`an edge log record for ${a.path} has no \`og-key\`, and the page store has no node for it, so its view was not counted.`,
		details: (): string => prose`
			A record without the edge's key is read by walking the page store for the path. The store
			has nothing for this path (it was never stored at origin, or it was evicted). Log
			\`og-key\` in the edge's records, or let the path be stored at origin. Said once per run of
			such records.
		`
	},
	state_after_answer: {
		text: (a: { owner: string; what: string; route: string }): string =>
			`the vary owner \`${a.owner}\` changed its state (${a.what}) on ${a.route} after the answer left, so the change was not sent.`,
		details: (): string => prose`
			Core asks each vary owner for the state it keeps (its \`persist\` lines) once, when it
			builds the answer's headers. A change after that (a read in a late region, a later part of
			a streamed page) cannot reach the browser, so the visitor's next request does not see it.
			Read before the stream starts: await the read in the page's load. Said once per route.
		`
	},
	keyed_after_public_headers: {
		text: (a: { vary: string; cacheControl: string; route: string }): string =>
			`${a.route} read the keyed vary \`${a.vary}\` after its answer left with \`cache-control: ${a.cacheControl}\`.`,
		details: (): string => prose`
			A keyed answer is private unless an edge proved its key, but this vary was read after the
			headers had gone out (a late region, a later part of a streamed page), so they could not be
			made private: a shared cache may keep this visitor's render for others. Read the vary
			before the stream starts, or drop the \`setHeaders\` that made the answer public. Said once
			per route.
		`
	},
	visitor_failed: {
		text: (): string => "the app's `visitor` function threw, so the request has no visitor —",
		details: (): string => prose`
			\`ogygia.handle({ visitor })\` names who a request is, once per request chain. It threw,
			so the chain is read as having no visitor (anonymous). The error follows the message. Said
			once per run of failures.
		`
	},
	inert_cookie_read: {
		text: (a: { cookie: string }): string =>
			`app code read the cookie \`${a.cookie}\`, which \`vary.inert\` says no render depends on.`,
		details: (): string => prose`
			A cookie listed in \`ogygia.handle({ vary: { inert } })\` is neither a credential nor a
			vary: the app says its renders never read it. This one was read, so the render varies per
			visitor, as with any cookie read. Remove the cookie from \`inert\`, or stop reading it.
			Said once per cookie.
		`
	},
	rule_keyed_public_narrowed: {
		text: (a: { detail: string }): string =>
			`rule broken, the app made a keyed answer no edge proved public: ${a.detail}`,
		details: (): string => prose`
			Dev and e2e builds only. The answer read a keyed vary, and no edge in front proved the key it
			was stored under, so core made it private whatever \`cache-control\` the app set. The app
			had set it public. Remove that \`public\`, or put an edge function in front that proves the
			key (the page store's edges).
		`
	},
	rule_answer_not_owned: {
		text: (a: { detail: string }): string =>
			`rule broken, an answer that read a keyed vary left without core's answer path: ${a.detail}`,
		details: (): string => prose`
			Dev and e2e builds only (a rule ogygia checks on itself). Every answer core serves passes
			one path that asks the vary owners to persist and writes the cache verdict. This request
			read a keyed vary, and its answer left without that path: a plugin answered outside
			\`ogygia.handle\`. A bug in that plugin: please report it.
		`
	},
	region_render_failed: {
		text: (): string => 'region render failed:',
		details: (): string => prose`
			A region's server render threw, so the islands endpoint answered 500 and the page keeps
			the region's fallback. The error follows the message, in the server's log only: the
			visitor's answer says nothing of it.
		`
	},
	cookie_set_before_handle: {
		text: (a: { names: string }): string =>
			`cookies set before ogygia's handle ran never reach this response: ${a.names}`,
		details: (): string => prose`
			Dev only. A hook earlier in \`sequence()\` than \`ogygia.handle()\` set or deleted a cookie,
			and a table from \`@ogygia/router\` answered from the hook. Kit adds a request's cookies
			only to the responses \`resolve()\` builds, so the router sends them itself, but it sees
			only the cookies set once \`ogygia.handle()\` ran. Put \`ogygia.handle()\` first in
			\`sequence()\`.
		`
	},
	visitor_not_saved: {
		text: (a: { cookie: string }): string =>
			`a new visitor id could not be saved in the ${a.cookie} cookie, because the answer had already gone out:`,
		details: (): string => prose`
			Dev only. \`anonymousVisitor()\` met a visitor with no id cookie for the first time in a
			part of the page streamed after the answer left (a late region, or a streamed page after
			its first part), so the cookie could not go with it. The id still serves this render, but
			the next request gets a new one, and an experiment may put the visitor in another group.
			Read \`c.visitor\` before the answer leaves (in a load, or the page's first part) so the
			cookie goes with it.
		`
	},
	late_region_failed: {
		text: (): string => 'a part of a streamed page failed after the page went out:',
		details: (): string => prose`
			A late region's promise rejected, or a streamed page threw after its first part was sent.
			The status and headers had gone out already, so the slot shows an error card in place of
			that part. The card shows the visitor no detail: only an \`error(status, message)\` the
			code threw on purpose shows its message. The error follows this message, in the server's
			log only.
		`
	},
	rate_limit_shared_address: {
		text: (a: { address: string }): string =>
			`the region render budget is spent for ${a.address}, a proxy's address: every visitor behind it shares one budget`,
		details: (): string => prose`
			The islands endpoint's render budget (\`ogygia({ rateLimit })\`) is per client address, the
			one your adapter gives (\`event.getClientAddress()\`). This address is private, loopback or
			link-local, so no visitor has it: it is a reverse proxy's or a load balancer's, and every
			visitor behind it shares one budget, so normal traffic gets 429s. Tell your adapter which
			header holds the visitor's address (adapter-node: \`ADDRESS_HEADER\`, with \`XFF_DEPTH\` for
			\`X-Forwarded-For\`). Said once per server.
		`
	},
	region_render_abandoned: {
		text: (a: { ms: number }): string =>
			`a region render ran past ${a.ms} ms and was abandoned: its hole kept its fallback`,
		details: (): string => prose`
			A hole's render did not finish within its deadline, so the islands endpoint answered with
			the fallback and gave the render's slot to the next hole. The render still runs (a render
			cannot be cancelled) until what it awaits ends. Renders that outlive their deadline usually
			await an upstream that hangs: give that fetch a timeout of its own. Said once each time a
			render is abandoned while no other is.
		`
	},
	kit_env_unshipped: {
		text: (a: { reason: string }): string => prose`
			SvelteKit's public env could not be written into a \`csr = false\` page (${a.reason}), so
			its islands read their dynamic public variables as \`undefined\`.
		`,
		details: (): string => prose`
			On a \`csr = false\` page Kit's client never starts, so ogygia writes Kit's public env into
			the page for the islands that import \`$app/env/public\` (Kit 2: \`$env/dynamic/public\`). A variable's value could not be
			serialized: a schema returned a value devalue cannot carry (a function, a class
			instance). Return plain data from the variable's \`schema\`: Kit itself cannot send that
			value to a \`csr = true\` page either.
		`
	},
	page_promise_pending: {
		text: (a: { path: string; ms: number }): string =>
			`a promise in the load data of ${a.path || 'a page'} is still pending after ${a.ms} ms: its response stays open until it settles`,
		details: (): string => prose`
			Dev only. A load returned a promise (Kit streaming), and the page's response waits for it:
			a page load streams its value into islands after the document, a router fetch settles it
			before the document goes out. There is no deadline: a slow stream is allowed, and the wait
			ends when the visitor leaves. A promise that never settles keeps the response open (and,
			on a router fetch, the page unsent) for as long as the visitor stays. Give the work behind
			it a timeout of its own. Said once per response.
		`
	},
	endpoint_props_decode_failed: {
		text: (): string => 'region endpoint 403: island module load / props decode failed',
		details: (): string => prose`
			The islands endpoint could not load the region's module, or could not decode the props in
			its address, so it refused the request and the page keeps the region's fallback. The
			error follows the message, in the server's log only: the visitor's answer says nothing of
			it.
		`
	},
	endpoint_foreign_key: {
		text: (a: { id: string; key: string; own: string }): string =>
			`region endpoint 403: id "${a.id}" was signed by key ${a.key}, this server signs with ${a.own}`,
		details: (): string => prose`
			Dev only. The region's address was signed by another deployment's key. Route the islands
			endpoint to the deployment that served the page, or give every deployment the same
			\`OGYGIA_SECRET\`.
		`
	},
	endpoint_bad_signature: {
		text: (a: { id: string }): string => `region endpoint 403: bad signature for id "${a.id}"`,
		details: (): string => prose`
			Dev only. The region's address does not carry a valid signature: it was edited, or
			truncated on the way. The endpoint refuses it.
		`
	},
	public_hole_read_visitor: {
		text: (a: { region: string; read: string }): string =>
			`the public region "${a.region}" read \`${a.read}\`, so its answer was not cached.`,
		details: (): string => prose`
			A region marked \`public: 'same-for-every-visitor'\` renders as a logged-out visitor:
			no cookies, no personal headers, empty \`locals\`, no client address, no page data.
			This one asked for one of them, so it got nothing, and its answer is sent with
			\`no-store\` and kept by no cache. Take the read out of the component, or drop
			\`public\` and \`sMaxAge\` from its preset.
		`
	},
	endpoint_unknown_id: {
		text: (a: { id: string; component?: string; known: number }): string =>
			`region endpoint 403: id "${a.id}"${a.component ? ` (component ${a.component})` : ''} is not in the server manifest (${a.known} known)`,
		details: (): string => prose`
			Dev only. The address names a region this server's build does not have: the page came
			from another build, or the region was renamed. After a deploy the page reloads its
			regions from the current build.
		`
	},
	live_props_not_serializable: {
		text: (a: { entry: string; max: number }): string => prose`
			render:'live' region ${a.entry} has props that cannot cross the wire (non-serializable or
			>${a.max} b64 chars) — no revalidate endpoint minted (behaves like a static lake).
		`,
		details: (): string => prose`
			A live region refreshes from a signed address that carries its props. These props cannot
			be serialized, or are too large, so the region gets no address and never refreshes. Pass
			plain, small props.
		`
	},
	build_key_prerender: {
		text: (): string => prose`
			prerendered page mints region capabilities signed with a per-build random key — they stop
			verifying after your next deploy while the static HTML lives on. Set a stable
			OGYGIA_SECRET env var (or pass it to handle({ secret })) so prerendered holes survive
			redeploys.
		`,
		details: (): string => prose`
			A prerendered page keeps the addresses of its holes in static HTML. Signed with a random
			per-build key, they stop verifying after the next deploy. ${SECRET_FIX}
		`
	},
	secret_missing: {
		text: (): string => prose`
			OGYGIA_SECRET is not set: region capabilities are signed with this build's random key, so
			a page cached across a deploy, or served by another deployment than its islands endpoint,
			gets its holes refused (403, x-ogygia-deny: foreign-key). Set a stable OGYGIA_SECRET, or
			pass one to handle({ secret }).
		`,
		details: (): string => prose`
			Without a secret, each deployment signs with its own random key. A page cached across a
			deploy, or served by one backend while another answers its islands endpoint, gets its holes
			refused. ${SECRET_FIX}
		`
	},
	kit_start_ungated: {
		text: (a: { path: string }): string => prose`
			${a.path}: this csr=true page carries ogygia's runtime and Kit's start script, but ogygia could
			not hold Kit's start until the runtime booted: the script has no \`import("…")\` of Kit's
			entry in the form ogygia expects. Kit may start before the runtime, and a lake can come up
			empty.
		`,
		details: (): string => prose`
			Dev only. On a csr=true page with islands inside lakes, ogygia rewrites the one
			expression of Kit's inline start script that imports Kit's entry, so Kit starts after
			ogygia's runtime. Here it found Kit's script but no such expression: Kit changed how its
			start script loads its entry (an upgrade), or the app uses \`bundleStrategy: 'inline'\`,
			whose start script imports nothing. Report it with your Kit version; the canary
			\`packages/core/test/canary/kit-start-script.test.ts\` names the shapes ogygia knows.
		`
	},
	outside_page_data_unavailable: {
		text: (a: { path: string; miss: string }): string =>
			`${a.path}: the page's data for a render outside it is unavailable: ${a.miss}. The render sees an empty page.data.`,
		details: (): string => prose`
			A region rendered outside its page (an islands endpoint request) reads that page's
			\`page.data\`, which ogygia looks up from the page. The lookup failed for the reason given,
			so the region rendered with an empty \`page.data\`. A lookup waits at most 5 s, and a
			server process runs at most 8 page loads for lookups at once, up to their first answer
			(a streamed promise in the page's data goes on after its place is given back). A load that
			outlives its lookup keeps its place until ogygia's handle has finished answering it, and
			while every place is held that way, lookups miss at once without starting a load. Each
			page is said once until a lookup of it works again, and at most 10 lines a minute; every
			miss is counted (\`outside_page_data_missed\`).
		`
	},
	outside_page_data_missed: {
		text: (a: { misses: number; unsaid: number; window_s: number; ago_s: number }): string =>
			`${a.misses} page lookups missed in the ${a.window_s} s that began ${a.ago_s} s ago, ${a.unsaid} of them not said one by one. Their renders saw an empty page.data.`,
		details: (): string => prose`
			A region rendered outside its page could not get that page's \`page.data\`
			(\`outside_page_data_unavailable\` says why, once per page and at most 10 lines a minute).
			Every miss is counted, and a minute with misses that were not said one by one is summed up
			in this line on the next lookup after it.
		`
	},
	outside_page_lookups_stuck: {
		text: (a: { at_once: number; write_off_s: number }): string =>
			`all ${a.at_once} page loads for lookups are running past their lookup's deadline: lookups miss at once until one ends, or is written off ${a.write_off_s} s after it started.`,
		details: (): string => prose`
			A page lookup runs the page's server loads through Kit's data request, and a process runs
			at most 8 at once. A lookup gives up after 5 s and aborts its data request
			(\`event.request.signal\` fires in the page's loads), but a load that does not stop keeps its
			place. When every place is held that way, lookups miss at once instead of starting more
			loads. Said once each time a process gets there. Pass \`event.request.signal\` to the
			page's own upstream calls, or give them a timeout, so a given-up load ends.
		`
	},
	outside_page_nodes_differ: {
		text: (a: { path: string; why: string }): string =>
			`${a.path}: a page lookup that ran only the loads its regions need got an answer its plan did not hold (${a.why}); this route is now looked up whole.`,
		details: (): string => prose`
			A region rendered outside its page reads only some of the page's data, and the build knows
			which server loads can return it, so a lookup asks Kit to run every layout and to leave out
			the page's own load when that returns none of it. Kit's answer names the route it matched
			and the nodes it ran. Here the nodes were
			not the ones the build saw for that route, or Kit matched the page's path to another
			route a second time (a \`reroute\` hook that reads more than the path), so the answer was
			dropped and the page was looked up whole, as it is from now on in this process. Said once
			per route. Please report it with the route's files and your Kit version.
		`
	},
	outside_page_lookup_written_off: {
		text: (a: { path: string; s: number }): string =>
			`${a.path}: a page load for a lookup was still running ${a.s} s after it started; its place was freed, and it runs on uncounted.`,
		details: (): string => prose`
			A page lookup keeps its place until ogygia's handle has finished answering its data
			request, so at most 8 page loads run for lookups at once. One that never ends would keep
			its place for good: past this ceiling it is written off and its place goes to the next
			lookup. The load itself is not stopped (its \`event.request.signal\` was aborted already):
			pass that signal to the page's own upstream calls, or give them a timeout.
		`
	},
	outside_page_data_key: {
		text: (a: { path: string; key: string }): string => prose`
			${a.path}: a region rendered outside its page read page.data.${a.key}, which this page's
			server loads do not produce. A key a universal load (+page.ts / +layout.ts) returns exists
			only inside a full page render: return it from a server load, or pass it as a prop.
		`,
		details: (): string => prose`
			Outside a full page render only the server loads run. A key a universal load returns
			(\`+page.ts\`, \`+layout.ts\`) is missing there. Return it from a server load, or pass it
			to the region as a prop.
		`
	},
	router_css_lazy_unkeyed: {
		text: (a: { key: string }): string => prose`
			a router page imported with \`import()\` (${a.key}) registered its CSS key, but the
			build's router CSS registry gave no key lookup, so its CSS is never linked.
		`,
		details: (): string => prose`
			Dev and rules builds only. A server build rewrites a router module's \`import()\` of a page
			so the page registers its CSS key as it loads, and the generated
			\`ogygia:server/router-css\` module gives the lookup from key to stylesheet. Here a page
			registered but the registry gave none, so the two disagree about which pages are lazy. This
			is a bug in ogygia: please report it with the build output.
		`
	},
	route_config_key_unclaimed: {
		text: (a: { key: string; route: string }): string => prose`
			route ${a.route}: a plugin read \`config.${a.key}\`, but nothing claims that key, so
			ogygia never read it from the route's files and the plugin gets \`undefined\` on every
			Kit page.
		`,
		details: (): string => prose`
			ogygia reads a key of a route's \`export const config\` while it builds only when a
			plugin claims it: \`b.routeConfig(key)\` in the plugin's \`build\`, or
			\`"ogygia": { "routeConfig": ["<key>"] }\` in the \`package.json\` of a package with no
			Vite plugin. Install the package that owns the key as a dependency of the app, list its
			Vite plugin beside \`ogygia()\`, or, writing the plugin yourself, claim the key. Said once
			per key.
		`
	},
	router_css_inactive: {
		text: (): string => prose`
			a page rendered outside Kit's routes, but no plugin declared page modules, so its
			components' CSS is not linked. Using \`@ogygia/router\`? List \`router()\` from
			\`@ogygia/router/vite\` beside \`ogygia()\` in vite.config \`plugins\`.
		`,
		details: (): string => prose`
			Dev only. A page rendered outside Kit's routes needs a plugin to name its modules so their
			CSS can be linked. With \`@ogygia/router\`, add \`router()\` from \`@ogygia/router/vite\` to
			the Vite plugins.
		`
	},
	plugin_hook_failed: {
		text: (a: { name: string }): string => `a \`${a.name}\` hook failed —`,
		details: (): string => prose`
			A plugin's hook threw. ogygia logs it and goes on with the next plugin. The error follows
			the message.
		`
	},
	cut_response_unmarked: {
		text: (a: { status: number }): string => prose`
			a render cut short (status ${a.status}) could not be marked no-store: its headers cannot be
			changed —
		`,
		details: (): string => prose`
			A page or region answer the app's pass cut short (a cancelled request, an element it could
			not render) is marked \`cache-control: no-store\` so no cache keeps it for other visitors.
			This response's headers cannot be changed (a Response from \`fetch()\`, or
			\`Response.redirect()\`, handed back as it is), so it goes out with the headers it has. The
			error follows the message. Return a new Response (\`new Response(res.body, res)\`) from the
			hook or route that made it.
		`
	},
	personal_response_unmarked: {
		text: (a: { status: number }): string => prose`
			a page made for one browser (status ${a.status}) could not be marked private: its headers
			cannot be changed —
		`,
		details: (): string => prose`
			A page that carries something for one browser (its devtools events, the profiler's beacon,
			the devtools switch's cookie) is marked \`cache-control: private, no-store\` so no shared
			cache keeps it. This response's headers cannot be changed (a Response from \`fetch()\`, or
			\`Response.redirect()\`, handed back as it is), so it goes out with the headers it has, and a
			shared cache could keep it. The error follows the message. Return a new Response
			(\`new Response(res.body, res)\`) from the hook or route that made it.
		`
	},
	request_cleanup_failed: {
		text: (): string => `a cleanup at the end of a request failed —`,
		details: (): string => prose`
			Work a request started (a timer, a stream, a fetch) is let go when its response ends or
			its visitor leaves. One of those cleanups threw. The response was not affected. The error
			follows the message.
		`
	},
	rule_request_scope_open: {
		text: (a: { detail: string }): string =>
			`rule broken, a request's work ends with its response: ${a.detail}`,
		details: (): string => prose`
			Dev and e2e builds only (a rule ogygia checks on itself). The work a request starts (its
			timers, streams, fetches) is let go once its response ends. A response ended with its
			request's work still held, which leaks with every request: an ogygia bug, please report it.
		`
	},
	rule_flight_kept_failure: {
		text: (a: { detail: string }): string =>
			`rule broken, no shared work keeps a failure: ${a.detail}`,
		details: (): string => prose`
			Dev and e2e builds only (a rule ogygia checks on itself). Shared work (a render, a fetch
			that callers join) keeps its answer for the next caller, but never a failure: the next
			caller tries again. One kept an error as its answer, so every later caller gets it.
		`
	},
	rule_page_lookup_key_skipped: {
		text: (a: { detail: string }): string =>
			`rule broken, a page lookup skipped a server load that returns a key its islands read: ${a.detail}`,
		details: (): string => prose`
			Dev and e2e builds only (a rule ogygia checks on itself). With \`datashake()\` listed, a
			page lookup for server islands runs every layout's server load, and skips the page's own
			server load when the build proved it returns none of the \`page.data\` keys the islands
			read. This lookup skipped it, but the page's load does return the key: the build read
			that load's keys wrong, and the island rendered without it. Please report it with the
			load's code. Removing \`datashake()\` makes every lookup run every load.
		`
	},
	rule_hole_page_read_unpredicted: {
		text: (a: { detail: string }): string =>
			`rule broken, a server island read what the build said its page look-up need not bring: ${a.detail}`,
		details: (): string => prose`
			Dev and e2e builds only (a rule ogygia checks on itself). With \`datashake()\` listed, the
			build reads each server island's code for the \`page.data\` keys it reaches and for reads of
			\`page.params\` or \`page.route\`. An island that reads none of them skips the page
			look-up, and one that reads only some keys looks up only the server loads that can return
			them. This one read something else anyway, so it may have rendered with an empty value
			there. A read the analysis missed: please report it with the island's code.
			Removing \`datashake()\` makes every server island look the page up.
		`
	},
	rule_asset_not_prefixed: {
		text: (a: { detail: string }): string =>
			`rule broken, an asset URL is the request's prefix and its path: ${a.detail}`,
		details: (): string => prose`
			Dev and e2e builds only (a rule ogygia checks on itself). Within one request, ogygia asks
			Kit's \`asset()\` for the prefix it puts before a path once, then writes each of its URLs
			as that prefix and the path. This Kit answered a path some other way, so a URL ogygia
			wrote differs from Kit's own: please report it with your Kit version and \`paths\` config.
		`
	},
	rule_kept_unkeyed_read: {
		text: (a: { detail: string }): string =>
			`rule broken, a kept render reads nothing its key leaves out: ${a.detail}`,
		details: (): string => prose`
			Dev and e2e builds only (a rule ogygia checks on itself). A cached hole's render is kept
			for every later caller with the same key and the same value of each vary its leaf names.
			One that read something per visitor (a flag, a cookie, a header, \`locals\`) for an
			anonymous visitor, \`page.data\` with no page in its key, or a keyed vary its leaf does
			not name, was kept anyway, so other visitors get this visitor's answer. An ogygia bug,
			please report it.
		`
	},
	render_outlived_ttl: {
		text: (a: { store: string }): string =>
			`a render of the vary store "${a.store}" took longer than its own freshness, so it was served and not stored.`,
		details: (): string => prose`
			A stored copy ages from when its render read its data, so a render slower than the
			store's \`ttl\` (or one that outlived the \`changesAt\` of a vary it read) is out of date
			before it could be stored. It was served to its visitor and nothing was written or
			evicted. Said once until a render of the store is stored again. Make the render faster,
			or give the store a longer \`ttl\`.
		`
	},
	vary_settle_after_end: {
		text: (a: { store: string }): string =>
			`a ticket of the vary store "${a.store}" was settled after it ended, so nothing was stored.`,
		details: (): string => prose`
			A ticket's render is its request's: once the request ended (its visitor left, its
			stream was cut) or the ticket was settled once, the ticket has ended and \`settle\`
			writes nothing. Call \`settle\` synchronously in the step that sees the render's last
			chunk, and pass async work (an etag still being hashed) as a promise.
		`
	},
	vary_commit_unproved: {
		text: (a: { store: string; why: 'timeout' | 'failed'; mayHaveWritten: boolean }): string =>
			`a commit of the vary store "${a.store}" ended without proving it stored a fresh page (${a.why}${a.mayHaveWritten ? ', and a write may have landed: evicted again' : ''}).`,
		details: (): string => prose`
			A ticket's commit writes the page only behind its fence, and records it only once its
			puts answered and the fence held. This one ended without that proof: \`timeout\` (past
			\`COMMIT_TIMEOUT_MS\`), or \`failed\` (the entry promise rejected, a mark, fence or node
			read failed, or a put threw). When \`mayHaveWritten\` is true a write may have landed, so
			the page was evicted again, at once and after its puts settled. The page renders again
			on the next miss. See the vary backend's latency and errors.
		`
	},
	vary_evicted_failed: {
		text: (a: { store: string }): string =>
			`the \`evicted\` hook of the vary store "${a.store}" rejected: the origin evict stands.`,
		details: (): string => prose`
			Every evict of a vary store calls its \`evicted\` hook after the backend evict (the
			page store fans out to its edges there). It rejected, so the edges may keep their copies
			until purged or expired; the origin evict stands and \`evict\` still returns what it
			reached. See the hook's own error.
		`
	},
	postrender_vary_conflict: {
		text: (a: { store: string }): string =>
			`a leaf of the vary store "${a.store}" was rendered under other varies than its tree's node says, so it was not served.`,
		details: (): string => prose`
			A stored leaf's varies must be the walk's: the varies its nodes name, with the
			request's values. This one's differ, which a render whose read order changes from one
			request to the next does (a nondeterministic read order). The request renders without a
			flight.
		`
	},
	vary_commit_moved_streak: {
		text: (a: { store: string; streak: number }): string =>
			`${a.streak} commits of the vary store "${a.store}" in a row were refused because an evict moved their fence: nothing is being stored.`,
		details: (): string => prose`
			A commit writes nothing when an evict reached its resource since its render began (a
			bulk evict, by tags, prefix or vary, reaches every ticket of the store). When bulk
			evicts arrive faster than renders finish, no render is ever stored. Said once per streak
			(a stored commit ends it). Batch the evicts, or evict by resource.
		`
	},
	rule_region_answer_shared: {
		text: (a: { detail: string }): string =>
			`rule broken, a region answer left without its privacy headers: ${a.detail}`,
		details: (): string => prose`
			Dev and e2e builds only (a rule ogygia checks on itself). Every answer of the region
			endpoint carries \`Referrer-Policy: no-referrer\` (its URL is a capability, and must not
			reach another site in a Referer) and a \`Cache-Control\` that no shared cache keeps
			(\`no-store\`, or \`private\`), unless its preset says it is \`public\`, and then it sets
			no cookie. This one did not: something between the endpoint and the
			response (a plugin, a hook) changed its headers, or ogygia did. Please report it.
		`
	},
	rule_capability_not_path: {
		text: (a: { detail: string }): string =>
			`rule broken, a region capability was minted with more than a path: ${a.detail}`,
		details: (): string => prose`
			Dev and e2e builds only (a rule ogygia checks on itself). A region capability URL is
			always a path on the page's own origin (\`/…\`), so the browser fetches it from the same
			server that signed it. This one had a scheme or host (often a \`paths.base\` set to a
			full URL). An ogygia bug, or a configuration ogygia should refuse: please report it.
		`
	}
};

type Server = MessagesOf<typeof SERVER_ERRORS, typeof SERVER_WARNINGS>;
// (the tables reach a dev build and the server's, worded in dev and while prerendering — a production
// server prints the link alone; a browser bundle that reaches this module through shared code drops
// them. `?.`: a plain Node import has no `import.meta.env`, it gets the link alone)
const server: Server = /* @__PURE__ */ define_messages(
	import.meta.env?.DEV || import.meta.env?.SSR ? SERVER_ERRORS : null,
	import.meta.env?.DEV || import.meta.env?.SSR ? SERVER_WARNINGS : null,
	dev_or_prerender
);
export const OgygiaError: Server['OgygiaError'] = server.OgygiaError;
export const warn: Server['warn'] = server.warn;
export const line: Server['line'] = server.line;
