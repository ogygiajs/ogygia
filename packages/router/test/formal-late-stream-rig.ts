/**
 * THE LATE STREAM RIG (internal/notes/FORMAL.md, "Rigs"): the real `stream_document`,
 * `until_drained`, `merge_chunks`, `page_slot_chunks` and `late_region_chunks`
 * (packages/router/src/stream.ts), composed as router.ts composes them for a GET page with a page
 * generator and late regions, driven along every step of the design LateStream
 * (internal/formal/designs/LateStream.tla), comparing what the body carried, whether it ended, how
 * far the page generator ran and whether it was ended with the design's state after each step.
 *
 * The page generator is the rig's: its first yield is taken before the stream starts (as router.ts
 * takes it into the shell), and each later chunk waits on a gate the rig opens with the design's
 * outcome (a yield, a return or a throw); it counts the chunks it began and notes when its
 * `finally` ran. Each late region's promise is the rig's too, settled at the design's step (a value
 * that cannot bake is a number, which `bake_yield` refuses); a region that registers another
 * registers it as the request's late regions would (`take` hands it to `until_drained` once). The
 * request is a real request's scope (core's `request_scope`), closed when the design's request ends;
 * the visitor leaving is a cancel of the body. The rig reads the body as it is written, to its end or
 * its error. A spy on the stream controllers' `enqueue` counts the writes that throw on a body that
 * ended.
 *
 * The view is core's own (`watch_view`, packages/core/src/server/view.ts), watched for the request as
 * core's handle watches it, by an owner of `f:` whose `viewed` the rig records. The page reads the
 * vary `f:page` as it yields each chunk after the shell, and a region reads `f:r<n>` as it settles with
 * html. The handle's part the rig stands in for: as core's `own_response` does, the body read to its
 * end notes the answer ended whole and ends the request's scope, and a stop notes it cancelled; the
 * rig compares what the owner was told with the design's `counted`.
 */
import { vi } from 'vitest';
import type { Scope } from '@ogygia/machine';
import {
	late_region_chunks,
	merge_chunks,
	own_page,
	page_slot_chunks,
	PAGE_SLOT_ID,
	stream_document,
	until_drained
} from '../src/stream.ts';

export const { rig_bug_plan, rig_clean_plans, rig_of, rig_plan } =
	await import('../../../internal/formal/src/rigs.ts');

/** One of core's server modules, from source, typed by what the rig calls of it (its types would
 *  bring core's ambient build constants with them). Their state is in global slots, so the dist copy
 *  the router's stream imports shares it. */
const core = <T>(path: string): Promise<T> =>
	import(/* @vite-ignore */ new URL(`../../core/src/${path}`, import.meta.url).href) as Promise<T>;
type Registry = { install: () => void; close: () => void };
const { facts_of } = await core<{
	facts_of: (request: Request) => { status: number | null; ended: string | null };
}>('plugin/facts.ts');
const { OwnerRegistry } = await core<{
	OwnerRegistry: new (o: { owners: unknown[]; browser: unknown; opted: boolean }) => Registry;
}>('plugin/owners.ts');
const { set_vary_keyed } = await core<{ set_vary_keyed: (keyed: null) => void }>('plugin/reads.ts');
const { request_scope } = await core<{ request_scope: (request: Request) => Scope }>(
	'plugin/request-scope.ts'
);
const { app_vary, browser_owner } = await core<{
	app_vary: (request: Request, name: string, value?: string) => void;
	browser_owner: () => unknown;
}>('server/request-model.ts');
const { watch_view } = await core<{
	watch_view: (
		event: { url: URL; request: Request; isDataRequest: boolean },
		registry: Registry,
		visitor_bot: (request: Request) => boolean
	) => void;
}>('server/view.ts');

export const NAME = 'LateStream';
const DOC = '<html><head></head><body><main></main></body></html>';
const TAIL = '</body></html>';
const LATE_RE = /^<template data-og-late="([^"]+)">([\s\S]*)<\/template>$/;

type State = {
	st: string;
	open: boolean;
	tail: boolean;
	pg: string;
	ys: number;
	sp: number;
	pcard: boolean;
	reg: string[];
	rs: string[];
	wrote: boolean;
	unheard: boolean;
	counted: { taken: boolean; names: Array<readonly [string, number]> };
};
export type Plan = { states: State[]; walks: number[][] };

const slot_of = (r: number) => `r${r}`;
const region_html = (r: number) => `<p>region ${r}</p>`;
const page_html = (k: number) => `<p>page ${k}</p>`;

let failed_writes = 0;
let warned = 0;
let unhandled = 0;
let others = process.listeners('unhandledRejection');
const hear = () => {
	unhandled++;
};

type Region = { id: string; promise: Promise<unknown> };

/** What the owner of `f:` was told at each view: the names of its varies. */
let views_told: string[][] = [];
const REGISTRY = new OwnerRegistry({
	owners: [
		{
			prefix: 'f:',
			recompute: () => undefined,
			viewed: (_view: unknown, varies: ReadonlyMap<string, string | null>) =>
				void views_told.push([...varies.keys()].sort())
		}
	],
	browser: browser_owner(),
	opted: true
});
/** The vary a design part reads: the page's, or region r's. */
const vary_of = ([part, r]: readonly [string, number]) => (part === 'page' ? 'f:page' : `f:r${r}`);

/** One streamed page: its generator, its late regions, its request and the rig's reader. */
class Rig {
	started = 0;
	finished = false;
	readonly chunks: string[] = [];
	done = false;
	at_stop: number | null = null;
	readonly #gates: Array<(o: string) => void> = [];
	readonly #settle = new Map<
		number,
		{ resolve: (v: unknown) => void; reject: (e: unknown) => void }
	>();
	#registered: Region[] = [];
	readonly #answer = new Request('https://app.test/p');
	readonly #request = request_scope(this.#answer);
	#reader: ReadableStreamDefaultReader<Uint8Array> | null = null;

	async start(initial: number[]): Promise<void> {
		const url = new URL(this.#answer.url);
		watch_view({ url, request: this.#answer, isDataRequest: false }, REGISTRY, () => false);
		facts_of(this.#answer).status = 200;
		for (const r of initial) this.#register(r);
		const gen = this.#page();
		await gen.next();
		const take = () => {
			const more = this.#registered;
			this.#registered = [];
			return more.length ? more : null;
		};
		const late = take();
		const chunk_src = merge_chunks(
			page_slot_chunks(own_page(gen, this.#request)),
			late_region_chunks(late ?? [])
		);
		const res = stream_document(
			DOC,
			new Response(''),
			until_drained(chunk_src, take),
			PAGE_SLOT_ID,
			this.#request,
			this.#answer
		);
		const reader = (this.#reader = res.body!.getReader());
		const decoder = new TextDecoder();
		void (async () => {
			for (;;) {
				const n = await reader.read().catch(() => ({ done: true, value: undefined }) as const);
				if (n.done) {
					this.done = true;
					// (core's own_response: the body read to its end ends the request's scope)
					if (this.at_stop === null) this.#ends('body');
					return;
				}
				this.chunks.push(decoder.decode(n.value));
			}
		})();
	}

	async *#page(): AsyncGenerator<unknown> {
		try {
			yield page_html(0);
			for (let k = 1; ; k++) {
				this.started++;
				const o = await new Promise<string>((resolve) => this.#gates.push(resolve));
				if (o === 'done') return;
				if (o === 'throw') throw new Error('the page failed');
				app_vary(this.#answer, 'f:page', 'v');
				yield page_html(k);
			}
		} finally {
			this.finished = true;
		}
	}

	#register(r: number): void {
		const { promise, resolve, reject } = Promise.withResolvers<unknown>();
		this.#settle.set(r, { resolve, reject });
		this.#registered.push({ id: slot_of(r), promise });
	}

	page(o: string): void {
		this.#gates.shift()!(o);
	}

	region(r: number, o: string, nested: number | null): void {
		const s = this.#settle.get(r)!;
		this.#settle.delete(r);
		if (o === 'reject') return s.reject(new Error(`region ${r} failed`));
		if (o === 'unbaked') return s.resolve(42);
		if (nested !== null) this.#register(nested);
		app_vary(this.#answer, `f:r${r}`, 'v');
		s.resolve(region_html(r));
	}

	/** The answer ended `how`, as core's own_response notes it; a stop leaves the scope to its end. */
	#ends(how: 'body' | 'cancelled'): void {
		const facts = facts_of(this.#answer);
		facts.ended ??= how;
		if (how === 'body') this.#request.close();
	}

	leaves(): void {
		this.at_stop = this.chunks.length;
		this.#ends('cancelled');
		void this.#reader!.cancel();
	}

	request_ends(): void {
		this.at_stop = this.chunks.length;
		this.#ends('cancelled');
		this.#request.close();
	}
}

type Step =
	| { kind: 'leaves' | 'request_ends' | 'hangs' }
	| { kind: 'page'; how: string }
	| { kind: 'region'; r: number; how: string; nested: number | null };

const FAILED: ReadonlyMap<string, string> = new Map([
	['rejected', 'reject'],
	['unbaked', 'unbaked']
]);

function step_of(s: State, t: State): Step {
	if (s.st === 'streaming' && t.st === 'left') return { kind: 'leaves' };
	if (s.st === 'streaming' && t.st === 'ended') return { kind: 'request_ends' };
	for (let i = 0; i < s.reg.length; i++) {
		if (s.reg[i] !== 'pending' || t.reg[i] === 'pending') continue;
		if (t.reg[i] === 'hung') return { kind: 'hangs' };
		const nested = t.reg.findIndex((x, q) => s.reg[q] === 'none' && x !== 'none');
		return {
			kind: 'region',
			r: i + 1,
			how: FAILED.get(t.reg[i]!) ?? (nested === -1 ? 'html' : 'nest'),
			nested: nested === -1 ? null : nested + 1
		};
	}
	if (s.pg === 'running' && t.pg === 'hung') return { kind: 'hangs' };
	if (t.ys === s.ys + 1) return { kind: 'page', how: 'yield' };
	return { kind: 'page', how: t.pg === 'done' ? 'done' : 'throw' };
}

const describe_step = (step: Step): string => JSON.stringify(step);

/** What the body carried, by what each chunk is. */
function carried(rig: Rig): Map<string, number> {
	const n = new Map<string, number>();
	const add = (k: string) => n.set(k, (n.get(k) ?? 0) + 1);
	rig.chunks.forEach((c, i) => {
		if (i === 0) return add(c.startsWith('<html>') && c.endsWith('<main></main>') ? 'shell' : c);
		if (c === TAIL) return add('tail');
		const m = LATE_RE.exec(c);
		if (!m) return add(c);
		const card = m[2]!.includes('data-og-late-error');
		if (m[1] === PAGE_SLOT_ID) {
			if (card) return add('page card');
			const k = /^<p>page (\d+)<\/p>$/.exec(m[2]!);
			return add(k ? `page ${k[1]}` : c);
		}
		const r = /^r(\d+)$/.exec(m[1]!);
		if (!r) return add(c);
		if (card) return add(`${m[1]} card`);
		return add(m[2] === region_html(Number(r[1])) ? `${m[1]} html` : c);
	});
	return n;
}

/** What the body should have carried in the design's state `t`. */
function owed(t: State): Map<string, number> {
	const n = new Map<string, number>([['shell', 1]]);
	for (let k = 1; k <= t.sp; k++) n.set(`page ${k}`, 1);
	if (t.pcard) n.set('page card', 1);
	t.rs.forEach((x, i) => {
		if (x !== 'none') n.set(`${slot_of(i + 1)} ${x}`, 1);
	});
	if (t.tail) n.set('tail', 1);
	return n;
}

const STARTED: ReadonlySet<string> = new Set(['running', 'hung', 'done', 'threw', 'fell']);
const FINISHED: ReadonlySet<string> = new Set(['done', 'threw', 'fell', 'ended']);
const sorted = (m: Map<string, number>) =>
	JSON.stringify([...m].sort(([a], [b]) => a.localeCompare(b)));

/** What differs between the code and the design in state `t`, or null. */
function differs(rig: Rig, t: State): string | null {
	const got = carried(rig);
	const want = owed(t);
	if (sorted(got) !== sorted(want))
		return `the body carried ${sorted(got)}, the design ${sorted(want)}`;
	if (rig.done !== !t.open)
		return `the body ${rig.done ? 'ended' : 'is open'}, the design open ${t.open}`;
	const late = rig.at_stop !== null && rig.chunks.length > rig.at_stop;
	if ((late || failed_writes > 0) !== t.wrote)
		return `written after the stream stopped: ${rig.chunks.length - (rig.at_stop ?? rig.chunks.length)} chunks, ${failed_writes} refused writes; the design wrote ${t.wrote}`;
	const started = t.ys + (STARTED.has(t.pg) ? 1 : 0);
	if (rig.started !== started)
		return `the page began ${rig.started} chunks, the design ${started} (${t.pg})`;
	if (rig.finished !== FINISHED.has(t.pg))
		return `the page's finally ${rig.finished ? 'ran' : 'did not run'}, the design's page is ${t.pg}`;
	if (unhandled > 0 !== t.unheard)
		return `${unhandled} unhandled rejections, the design unheard ${t.unheard}`;
	const said =
		(t.pcard || t.pg === 'fell' ? 1 : 0) +
		t.reg.filter((x) => x === 'rejected' || x === 'unbaked').length;
	if (warned !== said)
		return `late_region_failed was said ${warned} times, the design ${said} (the page's failure and each region that rejected or could not bake)`;
	const names = t.counted.taken ? [...new Set(t.counted.names.map(vary_of))].sort() : [];
	const counted = names.length > 0 ? [names] : [];
	if (JSON.stringify(views_told) !== JSON.stringify(counted))
		return `the view told the owner ${JSON.stringify(views_told)}, the design counted ${JSON.stringify(counted)}`;
	return null;
}

/** Lets every microtask and promise the step queued run. */
async function settle(): Promise<void> {
	for (let i = 0; i < 12; i++) await new Promise<void>((r) => setImmediate(r));
}

function take(rig: Rig, step: Step): void {
	switch (step.kind) {
		case 'leaves':
			return rig.leaves();
		case 'request_ends':
			return rig.request_ends();
		case 'hangs':
			return;
		case 'page':
			return rig.page(step.how);
		case 'region':
			return rig.region(step.r, step.how, step.nested);
	}
}

/** Walks `path` of `plan` with a fresh page; what differed, or null. */
async function walk(plan: Plan, path: number[]): Promise<string | null> {
	failed_writes = 0;
	warned = 0;
	unhandled = 0;
	views_told = [];
	const first = plan.states[path[0]!]!;
	const rig = new Rig();
	await rig.start(first.reg.flatMap((x, i) => (x === 'pending' ? [i + 1] : [])));
	await settle();
	const at_start = differs(rig, first);
	if (at_start) return `at the start: ${at_start}`;
	for (let i = 1; i < path.length; i++) {
		const s = plan.states[path[i - 1]!]!;
		const t = plan.states[path[i]!]!;
		const step = step_of(s, t);
		take(rig, step);
		await settle();
		const d = differs(rig, t);
		if (d !== null) return `step ${i}, ${describe_step(step)}: ${d}`;
	}
	return null;
}

/** Walks every one of `plan`'s walks; what differed, each with its walk. */
export async function walks(plan: Plan, stop_at_first: boolean): Promise<string[]> {
	const out: string[] = [];
	const t0 = process.hrtime.bigint();
	try {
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
	} finally {
		const steps = plan.walks.reduce((n, w) => n + w.length - 1, 0);
		const s = (Number(process.hrtime.bigint() - t0) / 1e9).toFixed(1);
		process.stdout.write(`formal rig: ${plan.walks.length} walks, ${steps} steps, in ${s} s\n`);
	}
	return out;
}

/** The planted bugs the rig must tell apart: neither in `today` nor `unseen`. */
export const told = (): string[] => {
	const { planted, today, unseen } = rig_of(NAME);
	return planted.filter((b) => !today.includes(b) && !unseen.includes(b));
};

/** Counts the late failures said, the writes refused by a body that ended and the rejections no
 *  one handled (heard by the rig alone while it walks). */
export function rig_setup(): void {
	REGISTRY.install();
	others = process.listeners('unhandledRejection');
	process.removeAllListeners('unhandledRejection');
	process.on('unhandledRejection', hear);
	vi.spyOn(console, 'warn').mockImplementation((...a: unknown[]) => {
		if (String(a[0]).includes('late_region_failed')) warned++;
	});
	const enqueue = Reflect.get(ReadableStreamDefaultController.prototype, 'enqueue') as (
		this: ReadableStreamDefaultController<Uint8Array>,
		chunk?: Uint8Array
	) => void;
	vi.spyOn(ReadableStreamDefaultController.prototype, 'enqueue').mockImplementation(function (
		this: ReadableStreamDefaultController<Uint8Array>,
		chunk?: Uint8Array
	) {
		try {
			return enqueue.call(this, chunk);
		} catch (err) {
			failed_writes++;
			throw err;
		}
	});
}

export function rig_teardown(): void {
	REGISTRY.close();
	set_vary_keyed(null);
	process.off('unhandledRejection', hear);
	for (const l of others) process.on('unhandledRejection', l);
	vi.restoreAllMocks();
}
