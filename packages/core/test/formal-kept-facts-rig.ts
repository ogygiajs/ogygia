/**
 * THE KEPT FACTS RIG (internal/notes/FORMAL.md, "Rigs"): the real server code (ogygia's handle,
 * render-page.ts, kept-facts.ts) driven along every step of the design KeptFacts
 * (internal/formal/designs/KeptFacts.tla), comparing what the code keeps and answers with the
 * design's state after each step.
 *
 * Each step of the design is a request through the handle, or time passing: a page render begins
 * (its handle runs, its loads record the visitor's data, its holes are minted, and its response
 * waits), its response is made (2xx or 500), a write (a POST) begins and waits, the visitor's data
 * changes, the write ends, a hole asks (a GET hole, a batch whose holes carry two versions, or a
 * remote call rendering for the page), or 6 s pass (the keep time is 5 s: the rig's one tick).
 * After each step the rig asks the code's store for every visitor's fresh facts at every version
 * (`KeptFacts.at` drops facts out of date, as the design's next ask would), and after an ask it
 * compares the answer: the page render's facts (a hit, no lookup) or the lookup's (one lookup, the
 * visitor's data now).
 */
import { expect, vi } from 'vitest';
import * as devalue from 'devalue';
import { with_request_store } from '@sveltejs/kit/internal/server';

vi.mock('ogygia:server/sign', () => import('../src/server/hmac.ts'));
vi.mock('ogygia:server/route-config', () => ({ route_config: {} }));
vi.mock('ogygia:server/devtools-boot-url', () => ({ devtools_boot_url: '' }));

const { FIRST } = vi.hoisted(() => ({ FIRST: 'abcdef0126c1' }));

const reads_who = async () => {
	const { kit_render_context } = await import('../src/server/kit-context.ts');
	return {
		default: ($$renderer: { push(s: string): void }) => {
			const request = kit_render_context().get('__request__') as {
				page: { data: { who?: string } };
			};
			$$renderer.push(`<p>${request.page.data.who ?? 'nobody'}</p>`);
		}
	};
};

vi.mock('ogygia:server/server-plugins', () => ({ plugins: [], plugin_count: 0, measures: 0 }));
vi.mock('ogygia:server/server-manifest', () => ({
	load_server_regions: async () => ({ regions: { [FIRST]: reads_who } }),
	region_url: { [FIRST]: '/first.js' },
	region_name: {},
	region_render: {},
	render_region: {},
	region_reads_page_data: { [FIRST]: true },
	// `server`: a route the build knows, whose page.data no universal load changes; `universal`: one
	// a universal load can change; `dev`: one the build does not know
	route_page_nodes: {
		'/landing': { nodes: [true], universal: false },
		'/universal': { nodes: [true], universal: true }
	}
}));

const { handle } = await import('../src/hooks.ts');
const { mint_server_region } = await import('../src/server/region-endpoint.ts');
const { record_page } = await import('../src/page-seed-registry.ts');
const { kit_page_ready, kit_page_version } = await import('../src/server/kit-context.ts');
const { render_cache_clear } = await import('../src/server/render-cache.ts');
const { reset_page_lookups } = await import('../src/server/render-page.ts');
const { cookie_jar, facts_address, facts_version, KeptFacts, visitor_of, FACTS_KEPT_MS } =
	await import('../src/server/kept-facts.ts');
export const { rig_bug_plan, rig_clean_plans, rig_of, rig_plan } =
	await import('../../../internal/formal/src/rigs.ts');

export const NAME = 'KeptFacts';
const ORIGIN = 'https://app.test';
const ADDRESS = '198.51.100.4';
/** One tick of the design: kept facts a tick old are not kept (the rig runs at a keep of one
 *  tick). */
const TICK_MS = 6_000;
const PATHS: Readonly<Record<string, string>> = {
	server: '/landing',
	universal: '/universal',
	dev: '/unknown'
};

type Entry = { at: string; pv: [string, number] | []; moves: number; age: number };
type State = {
	route: string;
	data: Record<string, number>;
	write: Record<string, string>;
	moves: Record<string, number>;
	render: Record<string, { at: string }>;
	kept: Entry[];
	shown: unknown[];
	last: { at: string; pv: [string, number] | []; how: string; got: Entry };
};
export type Plan = { states: State[]; walks: number[][] };

const kit_data = (data: Record<string, unknown>) =>
	`${JSON.stringify({
		type: 'data',
		nodes: [{ type: 'data', data: JSON.parse(devalue.stringify(data)), uses: {} }]
	})}\n`;

const headers_of = (v: string): Record<string, string> => ({
	cookie: `who=${v}`,
	'user-agent': `rig-${v}`
});

/** What a page render of `v` records with data `d`, as its holes render it from kept facts. */
const recorded = (v: string, d: number) => `${v}@${d}`;
/** What a lookup of `v`'s page gives, with data `d`. */
const looked_up = (v: string, d: number) => `${v}#${d}`;

/** A world the rig drives: the server's data for each visitor, its lookups, and the requests in
 *  flight. */
class Rig {
	readonly data: Record<string, number> = {};
	lookups = 0;
	readonly #renders = new Map<string, { open: (ok: boolean) => void; done: Promise<unknown> }>();
	readonly #writes = new Map<string, { open: () => void; done: Promise<unknown> }>();
	readonly route: string;
	readonly page: string;
	readonly endpoint: string;

	constructor(route: string) {
		this.route = route;
		this.page = `${ORIGIN}${PATHS[route]}`;
		this.endpoint = mint_server_region(FIRST, {});
	}

	serve(
		request: Request,
		v: string,
		resolve: () => Promise<Response>,
		remote = false
	): Promise<Response> {
		const url = new URL(request.url);
		const event = {
			url,
			request,
			getClientAddress: () => ADDRESS,
			cookies: { get: () => undefined, getAll: () => [] },
			route: { id: url.pathname.startsWith('/__ogygia__') || remote ? null : url.pathname },
			params: {},
			isDataRequest: false,
			isRemoteRequest: remote,
			setHeaders() {},
			platform: undefined,
			locals: {},
			fetch: async () => {
				this.lookups++;
				return new Response(kit_data({ who: looked_up(v, this.data[v] ?? 0) }));
			}
		};
		return with_request_store({ event, state: {} } as never, async () =>
			handle()({ event, resolve } as never)
		);
	}

	/** The page version of `u`'s data `d` on this route. */
	version(u: string, d: number): string {
		const text = JSON.stringify({ who: recorded(u, d) });
		return facts_version(text, this.route === 'server' ? 'plain' : 'json');
	}

	async render_begins(v: string): Promise<void> {
		const gate = Promise.withResolvers<boolean>();
		const reached = Promise.withResolvers<void>();
		const d = this.data[v] ?? 0;
		const done = this.serve(new Request(this.page, { headers: headers_of(v) }), v, async () => {
			record_page(
				{
					data: { who: recorded(v, d) },
					url: { href: this.page },
					params: {},
					route: { id: PATHS[this.route]! }
				},
				false
			);
			const minted = kit_page_version(FIRST);
			reached.resolve();
			const ok = await gate.promise;
			return new Response(`<!doctype html><html><body>${minted}</body></html>`, {
				status: ok ? 200 : 500,
				headers: { 'content-type': 'text/html' }
			});
		});
		this.#renders.set(v, { open: gate.resolve, done });
		await Promise.race([reached.promise, done]);
	}

	async render_answers(v: string, ok: boolean): Promise<void> {
		const r = this.#renders.get(v)!;
		this.#renders.delete(v);
		r.open(ok);
		await r.done;
	}

	async write_begins(v: string): Promise<void> {
		const gate = Promise.withResolvers<void>();
		const reached = Promise.withResolvers<void>();
		const request = new Request(`${ORIGIN}/api/cart`, {
			method: 'POST',
			body: '{}',
			headers: { referer: this.page, ...headers_of(v) }
		});
		const done = this.serve(request, v, async () => {
			reached.resolve();
			await gate.promise;
			return new Response('{}');
		});
		this.#writes.set(v, { open: gate.resolve, done });
		await Promise.race([reached.promise, done]);
	}

	async write_ends(v: string): Promise<void> {
		const w = this.#writes.get(v)!;
		this.#writes.delete(v);
		w.open();
		await w.done;
	}

	/** A hole of `v` asks for `u`'s data `d`: alone, in a batch beside a hole with no version, or a
	 *  remote call rendering for the page. What it rendered, and how many lookups it made. */
	async asks(
		v: string,
		u: string,
		d: number,
		how: string
	): Promise<{ out: string; lookups: number }> {
		const before = this.lookups;
		const headers = { referer: this.page, 'sec-fetch-site': 'same-origin', ...headers_of(v) };
		const at = `${this.endpoint}&pv=${this.version(u, d)}`;
		let out: string;
		if (how === 'hole') {
			out = await (
				await this.serve(
					new Request(new URL(at, ORIGIN), { headers }),
					v,
					async () => new Response('')
				)
			).text();
		} else if (how === 'mixed') {
			const request = new Request(new URL('/__ogygia__', ORIGIN), {
				method: 'POST',
				body: JSON.stringify([at, this.endpoint]),
				headers: { ...headers, 'content-type': 'application/json' }
			});
			out = await (await this.serve(request, v, async () => new Response(''))).text();
		} else {
			const request = new Request(`${ORIGIN}/_app/remote/abc/query`, { headers });
			await this.serve(
				request,
				v,
				async () => {
					await kit_page_ready(true);
					return new Response('{}');
				},
				true
			);
			out = '';
		}
		return { out, lookups: this.lookups - before };
	}

	/** The facts the code keeps for `u` at version `d`, fresh, as their text, or null. */
	kept(u: string, d: number): string | null {
		const jar = cookie_jar(`who=${u}`);
		const visitor = visitor_of(jar, new Headers(headers_of(u)), ADDRESS);
		const at = facts_address(visitor, new URL(this.page), this.version(u, d));
		return KeptFacts.get().at(at)?.text ?? null;
	}
}

type Step =
	| { kind: 'render_begins' | 'write_begins' | 'write_lands' | 'write_ends'; v: string }
	| { kind: 'render_answers'; v: string; ok: boolean }
	| { kind: 'asks'; v: string; pv: [string, number] | []; how: string }
	| { kind: 'ticks' };

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function step_of(s: State, t: State): Step {
	for (const v of Object.keys(s.render)) {
		if (s.render[v]!.at === 'none' && t.render[v]!.at !== 'none')
			return { kind: 'render_begins', v };
		if (s.render[v]!.at !== 'none' && t.render[v]!.at === 'none')
			return {
				kind: 'render_answers',
				v,
				ok: s.route !== 'server' || !same(s.shown, t.shown)
			};
		if (s.write[v] !== t.write[v])
			return {
				kind:
					t.write[v] === 'begun'
						? 'write_begins'
						: t.write[v] === 'landed'
							? 'write_lands'
							: 'write_ends',
				v
			};
	}
	if (t.last.at !== 'none') return { kind: 'asks', v: t.last.at, pv: t.last.pv, how: t.last.how };
	return { kind: 'ticks' };
}

const describe_step = (step: Step): string => JSON.stringify(step);

/** What differs between the code and the design in state `t`, after `step`, or null. */
function store_differs(rig: Rig, t: State): string | null {
	for (const u of Object.keys(t.data))
		for (let d = 0; d <= Math.max(1, ...Object.values(t.data)); d++) {
			const e = t.kept.find((x) => x.at === u && same(x.pv, [u, d]));
			const fresh = e !== undefined && t.moves[u] === e.moves;
			const want = fresh ? JSON.stringify({ who: recorded(u, d) }) : null;
			const got = rig.kept(u, d);
			if (got !== want)
				return `the code keeps ${got ?? 'nothing'} for ${u} at version ${d}, the design ${want ?? 'nothing'}`;
		}
	return null;
}

async function take(rig: Rig, step: Step, t: State): Promise<string | null> {
	switch (step.kind) {
		case 'render_begins':
			await rig.render_begins(step.v);
			return null;
		case 'render_answers':
			await rig.render_answers(step.v, step.ok);
			return null;
		case 'write_begins':
			await rig.write_begins(step.v);
			return null;
		case 'write_lands':
			rig.data[step.v] = (rig.data[step.v] ?? 0) + 1;
			return null;
		case 'write_ends':
			await rig.write_ends(step.v);
			return null;
		case 'ticks':
			vi.advanceTimersByTime(TICK_MS);
			return null;
		case 'asks': {
			const [u, d] = step.pv.length === 2 ? step.pv : [step.v, rig.data[step.v] ?? 0];
			const { out, lookups } = await rig.asks(step.v, u, d, step.how);
			const hit = t.last.got.at !== 'none';
			const want = hit
				? `<p>${recorded(t.last.got.at, t.last.got.pv[1] as number)}</p>`
				: `<p>${looked_up(step.v, rig.data[step.v] ?? 0)}</p>`;
			if (lookups !== (hit ? 0 : 1))
				return `the code looked the page up ${lookups} times, the design ${hit ? 'hits' : 'looks it up once'}`;
			if (step.how !== 'remote' && !out.includes(want))
				return `the code rendered ${out.slice(0, 200)}, the design ${want}`;
			return null;
		}
	}
}

/** Walks `path` of `plan` from a fresh process; what differed, or null. */
async function walk(plan: Plan, path: number[]): Promise<string | null> {
	reset_page_lookups();
	render_cache_clear();
	const first = plan.states[path[0]!]!;
	const rig = new Rig(first.route);
	for (const v of Object.keys(first.data)) rig.data[v] = 0;
	const at_start = store_differs(rig, first);
	if (at_start) return `at the start: ${at_start}`;
	for (let i = 1; i < path.length; i++) {
		const s = plan.states[path[i - 1]!]!;
		const t = plan.states[path[i]!]!;
		const step = step_of(s, t);
		const d = (await take(rig, step, t)) ?? store_differs(rig, t);
		if (d !== null) return `step ${i}, ${describe_step(step)}: ${d}`;
	}
	return null;
}

/** Walks every one of `plan`'s walks; what differed, each with its walk. */
export async function walks(plan: Plan, stop_at_first: boolean): Promise<string[]> {
	const out: string[] = [];
	// (the walks fake `performance` and `Date`: their time is the process's own clock)
	const t0 = process.hrtime.bigint();
	try {
		await walk_all(plan, stop_at_first, out);
	} finally {
		const steps = plan.walks.reduce((n, w) => n + w.length - 1, 0);
		const s = (Number(process.hrtime.bigint() - t0) / 1e9).toFixed(1);
		process.stdout.write(`formal rig: ${plan.walks.length} walks, ${steps} steps, in ${s} s\n`);
	}
	return out;
}

async function walk_all(plan: Plan, stop_at_first: boolean, out: string[]): Promise<void> {
	for (const path of plan.walks) {
		const d = await walk(plan, path);
		if (d === null) continue;
		const steps = path
			.slice(1)
			.map(
				(s, i) => `  ${i + 1}. ${describe_step(step_of(plan.states[path[i]!]!, plan.states[s]!))}`
			);
		out.push([d, 'the walk:', ...steps].join('\n'));
		if (stop_at_first) break;
	}
}

/** The planted bugs the rig must tell apart: neither in `today` nor `unseen`. */
export const told = (): string[] => {
	const { planted, today, unseen } = rig_of(NAME);
	return planted.filter((b) => !today.includes(b) && !unseen.includes(b));
};

/** Holds time and the console for the walks; checks a tick is past the keep time. */
export function rig_setup(): void {
	vi.useFakeTimers({
		toFake: ['performance', 'Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval']
	});
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	expect(TICK_MS).toBeGreaterThan(FACTS_KEPT_MS);
}

export function rig_teardown(): void {
	reset_page_lookups();
	vi.useRealTimers();
	vi.restoreAllMocks();
}
