// The runtime's DOM-free work, run in Node: the fingerprint and signature hashes, the JSON lane of
// a props sidecar, the page cache, the region element's machines, the frame store's shared fetches,
// and the keyed body morph of a navigation against the unit tests' DOM shim
// (packages/core/test/_stubs/dom.ts; the shim's own work counts too).
//
// Hydration (the region element's boot and wake, hydrate_island, the scheduler) runs the same way in
// hydrate.bench.ts. The rest of the browser-only runtime (the router's navigation, the frame and lake
// stores, interaction replay) needs more of a real document and waits for Heisenbench's browser
// coverage.
import './timeline.ts';
import { el, frag } from '../test/_stubs/dom.ts';
import { bench } from '@bench/heisenbench/bench';
import { fingerprint_of, fnv1a, signature_of } from '../src/contract/hash.ts';
import { morph_children } from '../src/runtime/morph.ts';
import {
	answer_slots,
	give_answer_slots,
	keep_slots,
	kept_slot
} from '../src/runtime/slot-keep.ts';
import { parse_wire_text } from '../src/runtime/wire-format.ts';
import {
	import_again,
	is_failed_import,
	on_reload_needed,
	retry_url
} from '../src/runtime/import-again.ts';
import { ERRORS } from '../src/messages/core.ts';
import { class_given_up, give_up_class, page_value_reviver } from '../src/class-downloads.ts';
import { create_navigation } from '../src/runtime/navigation.ts';
import { create_soft_refresh } from '../src/runtime/soft-refresh.ts';
import { ConcurrencyGate, is_run_timeout } from '../src/runtime/concurrency.ts';
import { SERVER_WARNINGS } from '../src/messages/server.ts';
import {
	create_answer,
	create_hole,
	create_live,
	create_paint,
	create_region_life,
	create_wake,
	detached,
	new_lifetime
} from '../src/runtime/region-machines.ts';
import * as frames from '../src/runtime/frame-store.ts';
import { vouch_page_html as html } from '../src/runtime/html-sink.ts';
import { mailbox, rootLife, scope, STALE } from '@ogygia/machine';
import type { IslandHandle } from '../src/runtime/hydrate-core.ts';
import { block, header } from './fixtures.ts';
import { stamp_region_keys } from '../src/runtime/reconcile.ts';
import { ids_released, record_region_id } from '../src/runtime/region-ids.ts';
import { RemoteCache } from '../src/shims/kit-remote/remote-cache.ts';
import { boot_client_plugins, type ClientRealm } from '../src/runtime/client-plugins.ts';
import { told } from '../src/runtime/hook-told.ts';
import { client_region_mount } from '../src/runtime/region-hooks.ts';
import { subscribe_realms } from '../test/_hooks.ts';

bench(
	'concurrency gate: hole renders through a gate of four (some slow, some past their time)',
	async ({ n }) => {
		const gate = new ConcurrencyGate(4);
		const calls: Promise<number>[] = [];
		for (let i = 0; i < n; i++) {
			const ms = i % 7 === 0 ? 50 : i % 3; // one in seven runs past its time
			const fails = i % 5 === 0; // one in five throws (a hole whose render fails)
			calls.push(
				gate
					.run(
						() =>
							new Promise<number>((resolve, reject) =>
								setTimeout(() => (fails ? reject(new Error('render')) : resolve(i)), ms)
							),
						// one in eleven has almost no time: it gives up waiting, or is abandoned
						{ deadline_ms: i % 11 === 0 ? 1 : 20 }
					)
					.catch((e: unknown) => (is_run_timeout(e) ? -2 : -1))
			);
		}
		const out = await Promise.all(calls);
		// the abandoned ones still end (they hold no slot by then)
		await new Promise((r) => setTimeout(r, 60));
		// (and the warning the endpoint logs when the first is abandoned)
		const said = SERVER_WARNINGS.region_render_abandoned;
		return (
			out.filter((v) => v < 0).length +
			gate.active +
			gate.waiting +
			gate.abandoned +
			said.text({ ms: 20 }).length +
			said.details().length
		);
	},
	{ setup: () => ({ n: 120 }), scale: (_ctx, k) => ({ n: 120 * k }) }
);

bench(
	'import_again: chunks that failed to download, asked for again under fresh URLs',
	async ({ chunks }) => {
		let loaded = 0;
		for (const url of chunks) {
			// each chunk's first download fails as Chromium reports it; the retry gets a fresh URL
			const load = import_again(
				() => Promise.reject(new TypeError(`Failed to fetch dynamically imported module: ${url}`)),
				async (fresh) => fresh,
				url
			);
			try {
				await load();
			} catch {
				// the first attempt: the failure the caller sees (its flight then calls again)
			}
			const fresh = (await load()) as string;
			if (fresh === retry_url(url, 1)) loaded++;
			// a message that names no URL (Safari) is read as a failed download too
			if (is_failed_import(new TypeError('Importing a module script failed.'))) loaded++;
		}
		return loaded;
	},
	{
		setup: () => ({
			chunks: Array.from(
				{ length: 40 },
				(_, i) => `https://shop.test/_app/immutable/chunks/C${i.toString(36)}hunk.js?v=${i}`
			)
		}),
		scale: (ctx, k) => ({
			chunks: Array.from({ length: k }, () => ctx.chunks).flat()
		})
	}
);

bench(
	'the reload messages: a chunk no retry loads, a runtime that did not load',
	({ urls }) => {
		let n = 0;
		// the boot hands import-again its message (said once per page)
		on_reload_needed((url) => (n += url.length));
		const chunk = ERRORS.chunk_reload_needed;
		const runtime = ERRORS.runtime_load_failed;
		for (const url of urls) n += chunk.text({ url }).length;
		return n + chunk.details().length + runtime.text().length + runtime.details().length;
	},
	{
		setup: () => ({
			urls: Array.from(
				{ length: 40 },
				(_, i) => `https://shop.test/_app/immutable/chunks/C${i.toString(36)}hunk.js?og-retry=1`
			)
		}),
		scale: (ctx, k) => ({ urls: Array.from({ length: k }, () => ctx.urls).flat() })
	}
);

bench(
	'fnv1a: fingerprints of twenty CMS blocks',
	({ texts }) => {
		let n = 0;
		for (const t of texts) n += fingerprint_of('/_app/ogygia/og-region.e.js', '', t).length;
		return n;
	},
	{
		setup: () => ({ texts: Array.from({ length: 20 }, (_, i) => JSON.stringify(block(i))) }),
		scale: (ctx, k) => ({ texts: ctx.texts.map((t) => t.repeat(k)) })
	}
);

bench(
	'signature_of + fnv1a: a hole endpoint per region',
	({ endpoints }) => {
		let n = 0;
		for (const e of endpoints)
			n += signature_of('/_app/ogygia/og-region.e.js', e).length + fnv1a(e).length;
		return n;
	},
	{
		setup: () => ({
			endpoints: Array.from(
				{ length: 200 },
				(_, i) => `/__ogygia__/r?id=${i.toString(16)}&p=${'eyJibG9jayI6'.repeat(20)}&k=${i}`
			)
		})
	}
);

bench(
	'page values: wired values through the page-value reviver, a quarter of a class given up and read as missing (#2289)',
	({ refs, reviver }) => {
		let n = 0;
		for (const ref of refs) if (reviver(ref as never) !== undefined) n++;
		if (give_up_class('bench/page-values-gone#Stamp', 'failed', null)) n++;
		return n + (class_given_up('bench/page-values-kept#Stamp') ? 1 : 0);
	},
	{
		setup: () => {
			give_up_class('bench/page-values-gone#Stamp', 'failed', null);
			const reviver = page_value_reviver((ref: never) => {
				const { t, d } = ref as { t: string; d: unknown };
				if (t.startsWith('bench/page-values-gone'))
					throw Object.assign(new Error('transportable_class_missing'), {
						code: 'transportable_class_missing'
					});
				return d;
			});
			const refs = Array.from({ length: 200 }, (_, i) => ({
				k: 'wire',
				i: `w-${i}`,
				t: i % 4 === 0 ? 'bench/page-values-gone#Stamp' : 'bench/page-values-kept#Stamp',
				d: i
			}));
			return { refs, reviver };
		}
	}
);

bench(
	'parse_wire_text: the header config’s JSON-lane sidecar',
	({ text }) => parse_wire_text(text, true),
	{ setup: () => ({ text: JSON.stringify(header()) }) }
);

bench(
	"the router's machines: clicks that take over a navigation in flight, and soft refreshes it ends",
	async ({ n }) => {
		const nav = create_navigation();
		const soft = create_soft_refresh();
		let arrived = 0;
		for (let i = 0; i < n; i++) {
			// a soft refresh out when the visitor clicks: the navigation ends it
			soft.$go('refreshing', { href: '/a' });
			const refresh = soft.visit().task(async () => 'the page refreshed');
			nav.$go('claimed', { href: `/p${i}` });
			const mine = nav.epoch;
			if (soft.$kind === 'refreshing') soft.$go('idle');
			nav.$go('loading', { href: `/p${i}` });
			const page = nav.visit().task(async () => `<h1>p${i}</h1>`);
			// every third click is taken over by a newer one while its page is out
			if (i % 3 === 0) nav.$go('claimed', { href: `/p${i}b` });
			const [html] = await Promise.all([page, refresh]);
			if (typeof html !== 'string' || nav.epoch !== mine) {
				nav.$go('idle');
				continue;
			}
			nav.$go('settling', { href: `/p${i}` });
			nav.$go('idle');
			arrived++;
		}
		return arrived;
	},
	{ setup: () => ({ n: 60 }), scale: (_ctx, k) => ({ n: 60 * k }) }
);

function list(keys: number[]): string {
	const out = ['<ul class="results">'];
	for (const k of keys)
		out.push(
			`<li data-key="r${k}"><a href="/p/${k}">Result ${k}</a><span class="price">${(k * 13) % 997}</span></li>`
		);
	out.push('</ul>');
	return out.join('');
}

bench(
	'morph: a navigation reorders, edits and trims a keyed list',
	({ parent, next }) => {
		morph_children(parent as unknown as Element, next as unknown as Node[]);
		return parent.childNodes.length;
	},
	{
		setup: () => {
			const keys = Array.from({ length: 300 }, (_, i) => i);
			// a filter: every third result gone, the rest reversed in blocks of ten, a few new ones
			const kept = keys.filter((k) => k % 3 !== 0);
			const next: number[] = [];
			for (let i = 0; i < kept.length; i += 10) next.push(...kept.slice(i, i + 10).reverse());
			next.push(1000, 1001, 1002);
			const parent = el(`<main>${list(keys)}</main>`);
			return { parent, next: frag(list(next)) };
		}
	}
);

function shuffled(keys: number[]): number[] {
	const out = keys.slice();
	let seed = 7;
	for (let i = out.length - 1; i > 0; i--) {
		seed = (seed * 1103515245 + 12345) % 2147483648;
		const j = seed % (i + 1);
		[out[i], out[j]] = [out[j], out[i]];
	}
	return out;
}

const hundred = Array.from({ length: 100 }, (_, i) => i);
const reorders: [string, number[]][] = [
	['keeps its order', hundred],
	['moves its first result to the end', [...hundred.slice(1), 0]],
	['is reversed', hundred.slice().reverse()],
	['is shuffled', shuffled(hundred)]
];
for (const [name, next] of reorders) {
	bench(
		`morph: a keyed list of 100 results ${name}`,
		({ parent, next }) => {
			morph_children(parent as unknown as Element, next as unknown as Node[]);
			return parent.childNodes.length;
		},
		{ setup: () => ({ parent: el(`<main>${list(hundred)}</main>`), next: frag(list(next)) }) }
	);
}

bench(
	'morph: a navigation brings a page of new sections, each a fresh copy',
	({ parent, next }) => {
		morph_children(parent as unknown as Element, next as unknown as Node[]);
		return parent.childNodes.length;
	},
	{
		setup: () => {
			const section = (k: number) =>
				`<section><h2>Section ${k}</h2>${list(Array.from({ length: 10 }, (_, i) => k * 100 + i))}</section>`;
			const parent = el('<main><h1>A</h1><p>intro</p></main>');
			const next = ['<h1>B</h1>'];
			for (let k = 0; k < 30; k++) next.push(section(k));
			return { parent, next: frag(next.join('')) };
		}
	}
);

bench(
	'morph: a repair passes over the nodes a third party put first, and keeps every server sibling',
	({ parent, next }) => {
		morph_children(parent as unknown as Element, next as unknown as Node[]);
		return parent.childNodes.length;
	},
	{
		setup: () => {
			const row = (k: number) => `<p><b>n${k}</b> <button>${k}</button> <em>e</em></p>`;
			const rows = Array.from({ length: 60 }, (_, k) => row(k));
			const parent = el(`<main><i></i><u></u>${rows.join('<i></i>')}</main>`);
			return { parent, next: frag(rows.join('')) };
		}
	}
);

bench(
	'morph: a repair passes over third-party nodes between wrappers that hold keyed children',
	({ parent, next }) => {
		morph_children(parent as unknown as Element, next as unknown as Node[]);
		return parent.childNodes.length;
	},
	{
		setup: () => {
			const pair = (k: number) =>
				`<p>row ${k}</p><div class="card"><b id="k${k}">${k}</b><span>${k}</span></div>`;
			const pairs = Array.from({ length: 60 }, (_, k) => pair(k));
			const parent = el(`<main><i></i>${pairs.join('<i></i>')}</main>`);
			return { parent, next: frag(pairs.join('')) };
		}
	}
);

bench(
	'region machines: holes fetch, retry and answer; their islands arm and wake; live regions switch modes',
	({ n }) => {
		let left = 0;
		const leave = () => {
			left++;
		};
		const app: IslandHandle = { dispose: leave };
		for (let i = 0; i < n; i++) {
			const hole = create_hole();
			const answer = create_answer();
			const wake = create_wake();
			hole.$go('armed', { attempts: 0, denied: 0 });
			hole.visit().defer(leave); // (a schedule's listener)
			hole.$go('fetching', { attempts: 0, denied: 0, revalidate: false });
			if (i % 3 === 0) {
				// its fetch failed: it waits, re-arms, and tries again
				hole.$go('retrying', { attempts: 1, denied: 0, revalidate: false });
				hole.$go('armed', { attempts: 1, denied: 0 });
				hole.$go('fetching', { attempts: 1, denied: 0, revalidate: false });
			}
			if (i % 7 === 0) {
				hole.$go('failed');
				continue;
			}
			hole.$go('idle');
			answer.$go(i % 5 === 0 ? 'kept' : 'answered', { address: null });
			if (answer.$kind === 'kept') continue;
			wake.$go('armed', { tries: 0 });
			wake.visit().defer(leave); // (the capture, handed on to `waking`)
			wake.$go('waking', { tries: 0 });
			if (i % 11 === 0) wake.$go('failed', { error: i });
			else wake.$go('awake');
			wake.$go('cold');
		}
		for (let i = 0; i < n / 4; i++) {
			const live = create_live();
			live.$go('static', { bound: { address: 'a' } });
			live.visit().defer(leave); // (its subscription)
			live.$go('hydrating', { module: 'a', pending: { props: null } });
			live.$go('live', { module: 'a', app });
			live.visit().defer(() => app.dispose());
			live.$go('hydrating', { module: 'b', pending: { props: null } });
			live.$go('idle');
		}
		// frames that wait for their sheets: a newer one takes over the older one's visit
		let painted = 0;
		for (let i = 0; i < n / 4; i++) {
			const paint = create_paint();
			paint.$go('painting');
			const older = paint.epoch;
			paint.$go('painting');
			if (paint.epoch !== older) painted++;
			paint.$go('idle');
		}
		return left + painted;
	},
	{ setup: () => ({ n: 400 }), scale: (_ctx, k) => ({ n: 400 * k }) }
);

bench(
	'region life: each region connects with a lifetime, schedules, fails a fetch and schedules again, then leaves',
	({ n }) => {
		let left = 0;
		const leave = () => {
			left++;
		};
		for (let i = 0; i < n; i++) {
			const region = create_region_life();
			region.$go('connected', new_lifetime());
			region.data.life.defer(leave);
			region.$move('connected', 'scheduled', region.data);
			region.$move('scheduled', 'connected', region.data);
			region.$move('connected', 'scheduled', region.data);
			region.data.life.close();
			region.$go('detached', detached());
		}
		return left;
	},
	{ setup: () => ({ n: 400 }), scale: (_ctx, k) => ({ n: 400 * k }) }
);

bench(
	'region mailbox: each region’s wake path through its mailbox (connect, schedule, six waits), frames landing while it waits, a quarter leaving mid-wake',
	async ({ n }) => {
		let ran = 0;
		const wakes: Promise<unknown>[] = [];
		for (let i = 0; i < n; i++) {
			const life = scope();
			const box = mailbox(life);
			// the connect and its schedule firing: turns that run at once on an idle box
			box.post(() => {
				ran++;
			});
			box.post(() => {
				ran++;
			});
			// the wake: the island's wait for its slot, its module, the kit page, a visitor's replay,
			// its scheduler turn and its snippets, each a wait that lets the element's other events in
			wakes.push(
				box.ask(async (turn) => {
					for (let w = 0; w < 6; w++) if ((await turn.wait(Promise.resolve(w))) === STALE) return;
					ran++;
				})
			);
			// a frame landing while it waits (a turn of its own, between two of the wake's)
			box.post(() => {
				ran++;
			});
			if (i % 4 === 0) {
				// it leaves the page mid-wake: its wait is STALE, what it queued is dropped
				box.post(() => {
					ran++;
				});
				queueMicrotask(() => life.close());
			}
		}
		await Promise.all(wakes);
		return ran;
	},
	{ setup: () => ({ n: 200 }), scale: (_ctx, k) => ({ n: 200 * k }) }
);

bench(
	'frame store: twin holes share one fetch per address, copies leave with their own signals, a renewal is the address’s',
	async ({ n }) => {
		frames._reset();
		const settled: Promise<string | typeof STALE>[] = [];
		for (let i = 0; i < n; i++) {
			const a = `h${i}|p`;
			const fetcher = () => Promise.resolve(html(`<p>${i}</p>`));
			if (i % 4 === 0) {
				// a batch reserved it: both copies join; one leaves; the batch delivers
				frames.reserve(a);
				const leave = new AbortController();
				const leaving = frames.ensure(a, fetcher, { signal: leave.signal });
				const twin = frames.ensure(a, fetcher);
				leave.abort();
				frames.write({ a, v: frames.stamp(), html: html(`<p>batch ${i}</p>`) });
				settled.push(leaving, twin);
				continue;
			}
			if (i % 4 === 2) {
				// a batch reserved it, a copy joined, and a refresh (forced) came: the batch ends without
				// its part every other time, and the copy goes to a fetch of its own
				frames.reserve(a);
				const joined = frames.ensure(a, fetcher);
				const refresh = frames.ensure(a, fetcher, { force: true });
				if (i % 8 === 2) frames.release(a);
				settled.push(
					joined.catch(() => frames.ensure(a, fetcher)),
					refresh
				);
				continue;
			}
			const first = frames.ensure(a, fetcher);
			const leave = new AbortController();
			const twin = frames.ensure(a, fetcher, { signal: leave.signal });
			if (i % 3 === 0) leave.abort();
			if (i % 5 === 0) frames.renew(a, `/__ogygia__?id=h${i}&props=p&exp=2&sig=new`);
			settled.push(first, twin);
		}
		const out = await Promise.all(settled);
		let renewed = 0;
		for (let i = 0; i < n; i++) if (frames.renewal(`h${i}|p`) !== null) renewed++;
		frames._reset();
		return out.filter((html) => html !== STALE).length * 1000 + renewed;
	},
	{ setup: () => ({ n: 200 }), scale: (_ctx, k) => ({ n: 200 * k }) }
);

bench(
	'frame store: answers written at each address, newer ones applied, older requests and older data dropped',
	({ n }) => {
		frames._reset();
		let applied = 0;
		for (let i = 0; i < n; i++) {
			const a = `w${i % 50}|p`;
			const t = frames.stamp();
			// a refresh, then the slower answer of the request before it (dropped)
			if (frames.write({ a, v: t, html: html(`<p>${i}</p>`) })) applied++;
			if (frames.write({ a, v: t - 1, html: html(`<p>late ${i}</p>`) })) applied++;
			// two commands' answers with data versions, decoded out of order (the older is dropped)
			if (i % 4 === 0) {
				if (frames.write({ a, v: frames.stamp(), d: i + 2, html: html(`<p>v${i + 2}</p>`) }))
					applied++;
				if (frames.write({ a, v: frames.stamp(), d: i + 1, html: html(`<p>v${i + 1}</p>`) }))
					applied++;
			}
		}
		let shown = 0;
		for (let i = 0; i < 50; i++) if (frames.peek(`w${i}|p`) !== null) shown++;
		frames._reset();
		return applied * 100 + shown;
	},
	{ setup: () => ({ n: 400 }), scale: (_ctx, k) => ({ n: 400 * k }) }
);

bench(
	"navigation's reconcile keys: a page of regions, a fifth of them twins (one key each, by their order)",
	({ n }) => {
		const html: string[] = [];
		for (let i = 0; i < n; i++) {
			const fp = (i % 5 === 0 ? 7 : i).toString(16).padStart(16, '0');
			html.push(`<ogygia-region entry="/r.js" data-og-fp="${fp}"></ogygia-region>`);
		}
		const body = el(`<body>${html.join('')}</body>`) as unknown as ParentNode;
		// the next page's body, then the same regions stamped again (kept from an earlier visit)
		stamp_region_keys(body);
		stamp_region_keys(body);
		return body.querySelectorAll('ogygia-region').length;
	},
	{ setup: () => ({ n: 200 }), scale: (_ctx, k) => ({ n: 200 * k }) }
);

bench(
	"navigation's departed regions: the shared ids they owned, less the ones a staying region owns",
	({ n }) => {
		const body = el(
			`<body>${'<ogygia-region entry="/r.js"></ogygia-region>'.repeat(n)}</body>`
		) as unknown as ParentNode;
		const regions = [...body.querySelectorAll('ogygia-region')];
		const held: string[] = [];
		for (let i = 0; i < n; i++) {
			record_region_id(regions[i], `own-${i}`);
			record_region_id(regions[i], `shared-${i % 10}`);
			held.push(`own-${i}`);
		}
		for (let i = 0; i < 10 && i < n; i++) held.push(`shared-${i}`);
		// half leave the page; the next page's seed owns nothing
		const departed = regions.filter((_, i) => i % 2 === 0);
		for (const r of departed) r.remove();
		return ids_released(held, departed, body, {}).length;
	},
	{ setup: () => ({ n: 200 }), scale: (_ctx, k) => ({ n: 200 * k }) }
);

bench(
	'Kit query cache: islands make and look up entries, a navigation releases the ones only departed islands held',
	({ n }) => {
		const cache = new RemoteCache();
		let hit = 0;
		for (let i = 0; i < n; i++) {
			// Kit makes each query function's map and stores it, then looks entries up in it
			if (!cache.query_map.has(`q${i % 20}`)) cache.query_map.set(`q${i % 20}`, new Map());
			const entries = cache.query_map.get(`q${i % 20}`)!;
			entries.set(`p${i}`, { resource: { destroy() {} } });
			if (entries.get(`p${i}`) !== undefined) hit++;
		}
		cache.release_instances();
		return hit;
	},
	{ setup: () => ({ n: 400 }), scale: (_ctx, k) => ({ n: 400 * k }) }
);

/** The app's client realms, as the boot hands them over, each subscribed to the hooks it names. */
function boot_realms(realms: readonly ClientRealm[]): void {
	subscribe_realms(realms);
	boot_client_plugins(realms, false);
}

/** `n` regions of a page, each with its entry and its own file. */
function mounted_regions(n: number): Element[] {
	const page = el(
		`<main>${Array.from(
			{ length: n },
			(_, i) =>
				`<ogygia-region entry="/src/blocks/b${i % 12}.svelte" src="/_app/immutable/og-region.b${i % 12}.js"></ogygia-region>`
		).join('')}</main>`
	) as unknown as ParentNode;
	return [...page.querySelectorAll('ogygia-region')];
}

/** What the realms heard of each mount: the number of its URLs. */
const heard_mounts: number[] = [];

bench(
	"regionMount: a page's regions told to the app's two realms, each with its files as full URLs",
	({ regions }) => {
		let urls = 0;
		const page = rootLife();
		for (const region of regions) client_region_mount(region, page);
		page.close();
		for (const e of heard_mounts.splice(0)) urls += e;
		return urls;
	},
	{
		setup: () => {
			Object.defineProperty(document, 'baseURI', {
				value: 'https://shop.example.test/catalog',
				configurable: true
			});
			boot_realms([
				{
					name: 'devtools',
					client: { hooks: { regionMount: (e) => void heard_mounts.push(e.urls.length) } }
				},
				{
					name: 'analytics',
					client: {
						hooks: {
							regionMount: () => void heard_mounts.push(0),
							regionUnmount: () => void heard_mounts.push(0)
						}
					}
				}
			]);
			return { regions: mounted_regions(40) };
		},
		scale: (_ctx, k) => ({ regions: mounted_regions(40 * k) })
	}
);

bench(
	"told: a hook's answers from the app's realms (an after, a promise, a rejection, a throw)",
	async ({ n }) => {
		const hydrate = told('regionHydrate');
		const parsed = told('answerParsed');
		const target = el('<ogygia-region entry="/src/a.svelte"></ogygia-region>');
		const fragment = frag('<p>an answer</p>');
		const waits: unknown[] = [];
		for (let i = 0; i < n; i++) {
			const after = hydrate({ el: target as unknown as Element });
			if (typeof after === 'function') after();
			waits.push(parsed({ fragment: fragment as unknown as DocumentFragment }));
		}
		await Promise.all(waits);
		return waits.length;
	},
	{
		setup: () => {
			boot_realms([
				{ name: 'timing', client: { hooks: { regionHydrate: () => () => {} } } },
				{
					name: 'sanitizer',
					client: { hooks: { answerParsed: () => Promise.resolve() } }
				},
				{
					name: 'flaky',
					client: {
						hooks: {
							answerParsed: () => Promise.reject(new Error('a subscriber that rejects')),
							regionHydrate: () => {
								throw new Error('a subscriber that throws');
							}
						}
					}
				}
			]);
			return { n: 40 };
		},
		scale: (_ctx, k) => ({ n: 40 * k })
	}
);

bench(
	'slot keep: a region with no slots connects for the first time (every region pays this)',
	({ region }) => {
		keep_slots(region as unknown as Element);
		return region.childNodes.length;
	},
	{
		setup: () => ({
			region: el(`<ogygia-region>${list(Array.from({ length: 100 }, (_, i) => i))}</ogygia-region>`)
		})
	}
);

bench(
	'slot keep: an island with ten slots, nested ones too, connects for the first time',
	({ region }) => {
		keep_slots(region as unknown as Element);
		return kept_slot(region.querySelector('ogygia-slot') as unknown as Element)?.length ?? 0;
	},
	{
		setup: () => {
			const slots: string[] = [];
			for (let k = 0; k < 10; k++)
				slots.push(
					`<ogygia-slot data-og-slot="s${k}">${list([k])}<ogygia-slot data-og-slot="n${k}"><p>${k}</p></ogygia-slot></ogygia-slot>`
				);
			return { region: el(`<ogygia-region>${slots.join('')}</ogygia-region>`) };
		}
	}
);

bench(
	'slot keep: a hole answer with ten slots is placed over a page that kept the old ones',
	({ region, answer }) => {
		const by_id = answer_slots(answer as unknown as ParentNode);
		give_answer_slots(region as unknown as Element, by_id);
		return by_id.size;
	},
	{
		setup: () => {
			const slots = (word: string) =>
				Array.from(
					{ length: 10 },
					(_, k) => `<ogygia-slot data-og-slot="s${k}"><p>${word} ${k}</p></ogygia-slot>`
				).join('');
			const region = el(`<ogygia-region>${slots('old')}</ogygia-region>`);
			keep_slots(region as unknown as Element);
			return { region, answer: el(`<div>${slots('new')}</div>`) };
		}
	}
);

bench(
	'frame store: held values no write judged, each judged once, at its page’s ticket or a new one, over pages',
	({ n }) => {
		frames._reset();
		let page = {};
		frames.follow_page(() => page);
		let kept = 0;
		for (let i = 0; i < n; i++) {
			const a = `held${i % 16}|p`;
			if (i % 32 === 31) page = {};
			if (i % 3 === 0) frames.write({ a, v: frames.stamp(), d: i % 7, html: html(`<p>${i}</p>`) });
			const order = frames.judge(
				a,
				html(`<p>held ${i}</p>`),
				i % 2 === 0 ? i % 5 : undefined,
				i % 4 === 0 ? 'with the page' : 'since'
			);
			if (frames.peek(a)?.v === order.v) kept++;
		}
		frames._reset();
		return kept;
	},
	{ setup: () => ({ n: 200 }), scale: (_ctx, k) => ({ n: 200 * k }) }
);
