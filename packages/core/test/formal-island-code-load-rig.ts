/**
 * THE ISLAND CODE LOAD RIG (internal/notes/FORMAL.md, "Rigs"): the real loading of an island's code
 * (`import_entry`, packages/core/src/runtime/entry-locations.ts, over `import_file` and
 * `import_again`, packages/core/src/runtime/import-again.ts) driven along every step of the design
 * IslandCodeLoad (internal/formal/designs/IslandCodeLoad.tla), comparing each island's answer, the
 * downloads out, the map read out, each island's HEAD and its wait between rounds, how often each
 * file's module ran, each island's fallback report and the reloads said with the design's state
 * after each step. A map read must skip the HTTP cache to revalidate (`no-cache`), and a HEAD must
 * not use it at all (`no-store`): one asked otherwise differs.
 *
 * The rig is the page and the network. Each walk is a page of its own: its entry, its files and
 * its map sit under a folder of the walk's own, so nothing the runtime keeps of one walk's files
 * and map is another's, and the reload said once per page is said once per walk (each walk's
 * `say` is a sink of its own). The page's markup noted build 1's file as the entry's file; each
 * build the design deploys has its own. An island asks as core.ts's wake does
 * (`import_entry` of the entry), inside a context of its own (`AsyncLocalStorage`), so the HEAD it
 * sends and the wait it sets between rounds are told apart from another island's. The network is
 * the rig's: an `import()` of a URL (code-origins.ts `import_code`) waits for the design's step and
 * keeps its answer for that URL, as a browser's module map does; the timing entry of its download
 * is heard as it lands, as Chromium gives it. A fetch of the map or a HEAD waits the same way. The
 * page's timers are the rig's inside an island's context, fired only at the design's step; the
 * rollover's rounds are the design's (`Rounds`), its waits the policy's own.
 *
 * What it leaves out: a timing entry that lands after its import failed, or never (each is heard
 * as its download lands), and the browser offline.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { vi } from 'vitest';
import { backoffAfter } from '@ogygia/machine';
import type { Policy } from '@ogygia/machine';

export const { rig_bug_plan, rig_clean_plans, rig_of, rig_plan, told_in_part } =
	await import('../../../internal/formal/src/rigs.ts');

export const NAME = 'IslandCodeLoad';

const ORIGIN = 'https://app.test';
const BUILDS = [1, 2, 3];

/** The builds of the design's state: one more than the deploys it is drawn at. */
const builds_of = (s: { fl: string[] }) => BUILDS.slice(0, s.fl.length);

type State = {
	cur: number;
	del: number[];
	pl: string[];
	ld: string[];
	att: number[];
	fl: string[];
	broken: boolean[];
	ev: number[];
	mp: string;
	mk: number;
	ph: string[];
	tg: number[];
	rd: number[];
	seen: number[];
	held: boolean[];
	hurt: boolean[];
	rep: string[];
	said: number;
	asks: number;
	reused: boolean;
};
export type Plan = { states: State[]; walks: number[][]; sizes: Readonly<Record<string, string>> };

/** The rollover the walks run under: the policy's own, its rounds the design's. */
let rounds = 0;
const real_policies = await import('../src/policies.ts');
const rollover: Policy = {
	...real_policies.rollover,
	get attempts() {
		return rounds;
	}
};
vi.doMock('../src/policies.ts', () => ({ ...real_policies, rollover }));

/** The walk out now, by number: the folder its page sits in, and the key of what it says once. */
let walk_no = 0;
vi.doMock('@ogygia/machine', async (original) => {
	const real = await original<typeof import('@ogygia/machine')>();
	/** A sink that is a new one on each walk: what a page says once, each walk says once. */
	const per_walk =
		(make: typeof real.say) =>
		(options?: Parameters<typeof real.say>[0]): ReturnType<typeof real.say> => {
			let of = walk_no;
			let sink = make(options);
			const now = () => {
				if (of !== walk_no) [of, sink] = [walk_no, make(options)];
				return sink;
			};
			return {
				once: (key, speak) => now().once(key, speak),
				ok: (key) => now().ok(key),
				get size() {
					return now().size;
				}
			};
		};
	// (the build's macros make `say({...})` the trusted maker: both are the walk's)
	return { ...real, say: per_walk(real.say), trustedSay: per_walk(real.trustedSay) };
});

/** Each island's context: the island it is (0-based), for its HEAD and its waits. */
const island = new AsyncLocalStorage<number>();

type Out<T> = { resolve: (v: T) => void; reject: (e: unknown) => void };

/** One walk's page and network. */
class Walk {
	readonly entry: string;
	readonly map: string;
	readonly files: readonly string[];
	/** Each URL imported: its answer, kept as a module map keeps it. */
	readonly imports = new Map<string, { promise: Promise<unknown>; out: Out<unknown> | null }>();
	readonly fetches: Array<{
		kind: 'map' | 'head';
		url: string;
		island: number | undefined;
		out: Out<Response>;
	}> = [];
	readonly timers: Array<{ fn: () => void; ms: number; island: number }> = [];
	readonly runs = [0, 0, 0, 0];
	readonly calls: Array<{ state: 'pending' | 'woke' | 'failed'; build: number } | null>;
	readonly reports: boolean[][];
	reloads = 0;
	wrong: string | null = null;

	constructor(n: number) {
		const dir = `${ORIGIN}/w${++walk_no}/_app`;
		this.entry = `${dir}/ogygia/og-region.isl.js`;
		this.map = `${dir}/ogygia.json`;
		this.files = ['', ...BUILDS.map((b) => `${dir}/immutable/og-region.isl.B${b}.js`)];
		this.calls = Array.from({ length: n }, () => null);
		this.reports = Array.from({ length: n }, () => []);
	}

	file_of(url: string): number {
		return this.files.indexOf(url.replace(/\?.*$/, ''));
	}

	import(url: string): Promise<unknown> {
		const at = this.imports.get(url);
		if (at) return at.promise;
		let out!: Out<unknown>;
		const promise = new Promise<unknown>((resolve, reject) => (out = { resolve, reject }));
		// (an import no step lands is left: the walk ends with it)
		promise.catch(() => {});
		this.imports.set(url, { promise, out });
		return promise;
	}

	fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
		const url = String(input);
		const kind =
			url === this.map ? 'map' : this.file_of(url) > 0 && init?.method === 'HEAD' ? 'head' : null;
		if (kind === null)
			return Promise.reject(new Error(`formal rig: no fetch of ${url} is the design's`));
		const cache = kind === 'map' ? 'no-cache' : 'no-store';
		if (init?.cache !== cache)
			this.wrong ??= `the ${kind === 'map' ? 'map read' : 'HEAD'} is asked with cache ${String(init?.cache)}, not ${cache}`;
		let out!: Out<Response>;
		const promise = new Promise<Response>((resolve, reject) => (out = { resolve, reject }));
		this.fetches.push({ kind, url, island: island.getStore(), out });
		return promise;
	}

	/** The timing entry of a download of `url`, as Chromium gives it (status 0: no response). */
	hear(url: string, status: number): void {
		const entry = { name: url, responseStatus: status, responseStart: status > 0 ? 5 : 0 };
		for (const h of heard) h({ getEntries: () => [entry as unknown as PerformanceEntry] });
	}
}

let w: Walk | null = null;

/** The runtime's observers of the page's downloads (it makes one, once). */
const heard: Array<(list: { getEntries: () => PerformanceEntry[] }) => void> = [];

class RigObserver {
	constructor(cb: (list: { getEntries: () => PerformanceEntry[] }) => void) {
		heard.push(cb);
	}
	observe(): void {}
	disconnect(): void {}
}

vi.doMock('../src/runtime/code-origins.ts', async (original) => ({
	...(await original<typeof import('../src/runtime/code-origins.ts')>()),
	import_code: (url: string) => w!.import(url)
}));

const real_timeout = globalThis.setTimeout;
const real_clear_timeout = globalThis.clearTimeout;
const real_clear_interval = globalThis.clearInterval;
type Handle = { readonly rig: true };
const handles = new WeakMap<Handle, Walk['timers'][number]>();

function rig_timeout(fn: () => void, ms?: number, ...args: unknown[]): unknown {
	const at = island.getStore();
	if (at === undefined || w === null) return real_timeout(fn, ms, ...args);
	const timer = { fn: () => fn(...(args as [])), ms: ms ?? 0, island: at };
	w.timers.push(timer);
	const handle: Handle = { rig: true };
	handles.set(handle, timer);
	return handle;
}

function rig_clear(handle: unknown): void {
	const timer =
		typeof handle === 'object' && handle !== null ? handles.get(handle as Handle) : undefined;
	if (timer === undefined) {
		real_clear_timeout(handle as ReturnType<typeof setTimeout>);
		return;
	}
	const at = w?.timers.indexOf(timer) ?? -1;
	if (at >= 0) w!.timers.splice(at, 1);
}

type Mods = {
	import_entry: (entry: string) => Promise<{ build: number }>;
	note_entry_location: (entry: string, src: string) => void;
	on_reload_needed: (say: (url: string, error: unknown) => void) => void;
};

/** A fallback report, heard in the context of the island whose load fell back. */
function heard_report(report: { recovered: boolean }): void {
	const at = island.getStore();
	if (w === null) return;
	if (at === undefined) w.wrong ??= 'a fallback is reported outside any island';
	else w.reports[at]!.push(report.recovered);
}

let mods: Mods | null = null;

/** The runtime's modules, loaded once the page's globals are the rig's. */
async function runtime(): Promise<Mods> {
	if (mods !== null) return mods;
	const at = await import('../src/runtime/entry-locations.ts');
	const again = await import('../src/runtime/import-again.ts');
	at.on_entry_fallback(heard_report);
	return (mods = {
		import_entry: at.import_entry as Mods['import_entry'],
		note_entry_location: at.note_entry_location,
		on_reload_needed: again.on_reload_needed
	});
}

type Step =
	| { kind: 'deploys' }
	| { kind: 'asks'; island: number }
	| { kind: 'lands'; file: number; o: string }
	| { kind: 'map'; o: string }
	| { kind: 'head'; island: number; o: string }
	| { kind: 'pause'; island: number };

const there = (s: State, f: number) => !s.del.includes(f);

function step_of(a: State, b: State): Step {
	if (a.cur !== b.cur) return { kind: 'deploys' };
	const n = a.ph.length;
	const changed = (i: number) =>
		a.ph[i] !== b.ph[i] ||
		a.hurt[i] !== b.hurt[i] ||
		a.rd[i] !== b.rd[i] ||
		a.seen[i] !== b.seen[i] ||
		a.held[i] !== b.held[i] ||
		a.tg[i] !== b.tg[i] ||
		a.rep[i] !== b.rep[i];
	if (a.asks !== b.asks) {
		const may = [...Array(n).keys()].filter((i) => a.ph[i] === 'idle' || a.ph[i] === 'failed');
		// (an island that asks again and fails at once, as before, changes nothing of its own)
		return { kind: 'asks', island: may.find(changed) ?? may.find((i) => a.ph[i] === 'failed')! };
	}
	for (const f of builds_of(a)) {
		const at = f - 1;
		if (a.fl[at] === 'none' || a.fl[at] === b.fl[at]) continue;
		if (b.ev[at]! > a.ev[at]!) return { kind: 'lands', file: f, o: 'ok' };
		if (a.ld[at] === 'fresh') {
			const heard = b.pl[at];
			// (a file come whose import failed is broken from then on; one cut on the way is not)
			if (heard === 'came') return { kind: 'lands', file: f, o: b.broken[at] ? 'dep' : 'cut' };
			return { kind: 'lands', file: f, o: heard! };
		}
		if (b.ld[at] === 'stuck')
			return { kind: 'lands', file: f, o: !there(a, f) ? 'gone' : b.broken[at] ? 'dep' : 'cut' };
		const flipped = [...Array(n).keys()].some(
			(i) => a.ph[i] === 'load' && a.tg[i] === f && !a.hurt[i] && b.hurt[i]
		);
		return { kind: 'lands', file: f, o: flipped || there(a, f) ? 'drop' : 'gone' };
	}
	for (let i = 0; i < n; i++) {
		if (a.ph[i] === 'head' && b.ph[i] !== 'head') {
			if (b.ph[i] === 'pause') return { kind: 'head', island: i, o: 'gone' };
			// (gone lets the island's own copy of the map go, or a read out under a planted bug)
			const let_go = (a.mk !== 0 && b.mk === 0) || (a.mp === 'out' && b.mp === 'none');
			if (let_go) return { kind: 'head', island: i, o: 'gone' };
			// (else in its last round gone, no answer and there all fail alike, as the code does)
			return { kind: 'head', island: i, o: there(a, a.tg[i]!) ? 'there' : 'drop' };
		}
		if (a.ph[i] === 'pause' && b.ph[i] !== 'pause') return { kind: 'pause', island: i };
	}
	if (a.mp === 'out' && b.mp !== 'out') return { kind: 'map', o: String(b.mk) };
	throw new Error(
		`formal rig: no step of the design takes ${JSON.stringify(a)} to ${JSON.stringify(b)}`
	);
}

const describe_step = (step: Step): string => JSON.stringify(step);

/** Lets every promise the step queued run. */
const settle = () => new Promise<void>((r) => setImmediate(r));

/** Takes `step` on the code; what the code could not take, or null. */
function take(m: Mods, page: Walk, step: Step): string | null {
	switch (step.kind) {
		case 'deploys':
			return null;
		case 'asks': {
			const call: NonNullable<Walk['calls'][number]> = { state: 'pending', build: 0 };
			page.calls[step.island] = call;
			page.reports[step.island] = [];
			void island.run(step.island, () =>
				m.import_entry(page.entry).then(
					(mod) => {
						call.state = 'woke';
						call.build = mod.build;
					},
					() => {
						call.state = 'failed';
					}
				)
			);
			return null;
		}
		case 'lands': {
			const out = [...page.imports].filter(
				([url, x]) => x.out !== null && page.file_of(url) === step.file
			);
			if (out.length !== 1) return `${out.length} download(s) of file ${step.file} are out`;
			const [url, x] = out[0]!;
			const settle_with = x.out!;
			x.out = null;
			const status = { ok: 200, drop: 0, gone: 404, dep: 200, cut: 200 }[step.o]!;
			page.hear(url, status);
			if (step.o === 'ok') {
				page.runs[step.file]!++;
				settle_with.resolve({ build: step.file });
			} else
				settle_with.reject(new TypeError(`Failed to fetch dynamically imported module: ${url}`));
			return null;
		}
		case 'map':
		case 'head': {
			const kind = step.kind;
			const at = page.fetches.findIndex(
				(f) =>
					f.kind === kind && (kind === 'map' || f.island === (step as { island: number }).island)
			);
			if (at < 0) return `no ${kind} fetch is out`;
			const [f] = page.fetches.splice(at, 1);
			if (step.o === '0' || step.o === 'drop') f!.out.reject(new TypeError('fetch failed'));
			else if (kind === 'map')
				f!.out.resolve(
					Response.json({ './ogygia/og-region.isl.js': `./immutable/og-region.isl.B${step.o}.js` })
				);
			else f!.out.resolve(new Response(null, { status: step.o === 'gone' ? 404 : 200 }));
			return null;
		}
		case 'pause': {
			const at = page.timers.findIndex((t) => t.island === step.island);
			if (at < 0) return `island ${step.island + 1} has no timer set`;
			const [t] = page.timers.splice(at, 1);
			island.run(step.island, t!.fn);
			return null;
		}
	}
}

/** What differs between the code and the design in state `t`, or null. */
function differs(page: Walk, t: State): string | null {
	if (page.wrong !== null) return page.wrong;
	for (const f of builds_of(t)) {
		const out = [...page.imports].filter(([url, x]) => x.out !== null && page.file_of(url) === f);
		const want = t.fl[f - 1] === 'none' ? 0 : 1;
		if (out.length !== want)
			return `${out.length} download(s) of file ${f} are out, the design's ${t.fl[f - 1]}`;
		if (want === 1) {
			const url = out[0]![0];
			const at = t.att[f - 1]!;
			const named = t.ld[f - 1] === 'fresh' ? page.files[f]! : `${page.files[f]}?og-retry=${at}`;
			if (url !== named) return `file ${f} is asked for as ${url}, the design's ${named}`;
		}
		if (page.runs[f] !== t.ev[f - 1])
			return `file ${f}'s module ran ${page.runs[f]} time(s), the design's ${t.ev[f - 1]}`;
	}
	const maps = page.fetches.filter((f) => f.kind === 'map').length;
	if (maps !== (t.mp === 'out' ? 1 : 0)) return `${maps} map read(s) are out, the design's ${t.mp}`;
	const other = page.timers.filter((x) => x.island < 0 || x.island >= t.ph.length);
	if (other.length > 0) return `${other.length} timer(s) are no island's`;
	for (let i = 0; i < t.ph.length; i++) {
		const ph = t.ph[i]!;
		const heads = page.fetches.filter((f) => f.kind === 'head' && f.island === i);
		if (heads.length !== (ph === 'head' ? 1 : 0))
			return `island ${i + 1} has ${heads.length} HEAD(s) out, and is ${ph} in the design`;
		if (ph === 'head' && heads[0]!.url !== page.files[t.tg[i]!])
			return `island ${i + 1} asks whether ${heads[0]!.url} is gone, the design's file ${t.tg[i]}`;
		const timers = page.timers.filter((x) => x.island === i);
		if (timers.length !== (ph === 'pause' ? 1 : 0))
			return `island ${i + 1} has ${timers.length} timer(s) set, and is ${ph} in the design`;
		if (ph === 'pause') {
			const ms = backoffAfter(rollover, t.rd[i]!, 0);
			if (timers[0]!.ms !== ms)
				return `island ${i + 1} waits ${timers[0]!.ms} ms before its next round, the design's round ${t.rd[i]! + 1} ${ms} ms`;
		}
		const call = page.calls[i] ?? null;
		const now =
			call === null
				? 'idle'
				: call.state === 'pending'
					? 'waiting'
					: call.state === 'failed'
						? 'failed'
						: `woke${call.build}`;
		const want =
			ph === 'woke' ? `woke${t.tg[i]}` : ph === 'idle' || ph === 'failed' ? ph : 'waiting';
		if (now !== want) return `island ${i + 1} is ${now}, the design's ${want}`;
		const said = page.reports[i]!.map((r) => (r ? 'woke' : 'failed')).join(', ') || 'none';
		const report = t.rep[i] === 'none' || t.rep[i] === 'moved' ? 'none' : t.rep[i]!;
		if (said !== report)
			return `island ${i + 1}'s fallback reports are ${said}, the design's ${report}`;
	}
	if (page.reloads !== t.said)
		return `the page said ${page.reloads} reload(s), the design ${t.said}`;
	return null;
}

/** Walks `path` of `plan` on a page of its own; what differed, or null. */
async function walk(plan: Plan, path: number[]): Promise<string | null> {
	const first = plan.states[path[0]!]!;
	const page = new Walk(first.ph.length);
	w = page;
	const m = await runtime();
	m.note_entry_location(page.entry, page.files[1]!);
	m.on_reload_needed(() => page.reloads++);
	await settle();
	const at_start = differs(page, first);
	if (at_start) return `at the start: ${at_start}`;
	for (let i = 1; i < path.length; i++) {
		const a = plan.states[path[i - 1]!]!;
		const b = plan.states[path[i]!]!;
		const step = step_of(a, b);
		const refused = take(m, page, step);
		if (refused !== null) return `step ${i}, ${describe_step(step)}: ${refused}`;
		await settle();
		const d = differs(page, b);
		if (d !== null) return `step ${i}, ${describe_step(step)}: ${d}`;
	}
	return null;
}

/** Walks every one of `plan`'s walks; what differed, each with its walk. */
export async function walks(plan: Plan, stop_at_first: boolean): Promise<string[]> {
	const found: string[] = [];
	rounds = Number(plan.sizes.Rounds);
	const t0 = process.hrtime.bigint();
	try {
		for (const path of plan.walks) {
			const d = await walk(plan, path);
			if (d === null) continue;
			const steps = path
				.slice(1)
				.map(
					(st, i) =>
						`  ${i + 1}. ${describe_step(step_of(plan.states[path[i]!]!, plan.states[st]!))}`
				);
			found.push([d, 'the walk:', ...steps].join('\n'));
			if (stop_at_first) break;
		}
	} finally {
		w = null;
		const steps = plan.walks.reduce((n, x) => n + x.length - 1, 0);
		const secs = (Number(process.hrtime.bigint() - t0) / 1e9).toFixed(1);
		process.stdout.write(`formal rig: ${plan.walks.length} walks, ${steps} steps, in ${secs} s\n`);
	}
	return found;
}

/** The planted bugs the rig must tell apart: neither in `today` nor `unseen`. */
export const told = (): string[] => {
	const { planted, today, unseen } = rig_of(NAME);
	return planted.filter((b) => !today.includes(b) && !unseen.includes(b));
};

/** The page around the walks: its address, its network and its timers inside an island's context. */
export function rig_setup(): void {
	vi.stubGlobal('location', { href: `${ORIGIN}/a/page`, origin: ORIGIN });
	vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => w!.fetch(input, init));
	vi.stubGlobal('PerformanceObserver', RigObserver);
	vi.stubGlobal('setTimeout', rig_timeout);
	vi.stubGlobal('clearTimeout', rig_clear);
	vi.stubGlobal('clearInterval', (handle: unknown) =>
		handles.has(handle as Handle) ? rig_clear(handle) : real_clear_interval(handle as never)
	);
}

export function rig_teardown(): void {
	vi.unstubAllGlobals();
	vi.doUnmock('../src/policies.ts');
	vi.doUnmock('../src/runtime/code-origins.ts');
	vi.doUnmock('@ogygia/machine');
}
