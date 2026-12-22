/**
 * THE FIRST-VISIT RACE RIG (internal/notes/FORMAL.md, "Rigs"): core's real handle (its browser id,
 * the chain memo and the answer's persist, packages/core/src/server/request-model.ts) answering a
 * real flags instance's reads (packages/flags/src/session.ts and instance.ts: the chain's memo, the
 * `og-a` persist), driven along every step of the design FirstVisitRace
 * (internal/formal/designs/FirstVisitRace.tla), comparing each request's id, decisions, reads, the
 * lines its answer persisted, the browser's cookie jar and the ids minted with the design's state
 * after each step.
 *
 * Each walk defines a fresh instance with `stored({ secret })` first and a local adapter `vendor`
 * that handles `s` (so it is kept by record) and answers the design's `v`, declares the pure flag
 * `p` (hashed from `og-vid`) and `s`, and makes one core handle with the instance as its vary
 * owner. A send starts a request through the handle with the jar's cookies, its render held open;
 * a read is `decisions` on its event; an answer is core's answer path, then the render's end; a
 * receive keeps its Set-Cookie lines in the jar. The ids core mints are the rig's: the k-th is one
 * whose pure arm of `p` is the design's `Hash(k)`, so a design id and a code id stand for each
 * other.
 */
import { vi } from 'vitest';
import { answerNow } from '@ogygia/core/plugin/testing';
import { handle } from '@ogygia/core/server';
import type { RequestEvent } from '@sveltejs/kit';
import { defineAdapter, defineFlags, stored, type Decision, type Query } from '../src/index.ts';
import { decl_of, instance_of } from '../src/instance.ts';
import { decidePure } from '../src/pure.ts';
import { decode } from '../src/stored.ts';

export const { rig_bug_plan, rig_clean_plans, rig_of, rig_plan } =
	await import('../../../internal/formal/src/rigs.ts');

export const NAME = 'FirstVisitRace';

type Cookies = { vid: number; s: string };
type Req = {
	ph: string;
	ck: Cookies;
	after: boolean;
	vid: number;
	p: string;
	s: string;
	n: number;
	seen: { p: string; s: string }[];
	lv: number;
	ls: string;
};
type State = { jar: Cookies; req: Req[]; mints: number; last: Cookies };
export type Plan = { states: State[]; walks: number[][]; sizes: Readonly<Record<string, string>> };

const SECRET = 'race-secret';
const NONE = 'none';

const flush = async () => {
	for (let i = 0; i < 8; i++) await new Promise<void>((r) => setImmediate(r));
};

/** The design's arm for id `v`. */
const hash = (v: number) => (v % 2 === 1 ? 'a' : 'b');

/** A request's event as Kit gives a hook: its cookies are the ones it carried. */
function event_of(request: Request, cookies: Record<string, string>): RequestEvent {
	const url = new URL(request.url);
	return {
		request,
		url,
		params: {},
		route: { id: url.pathname },
		locals: {},
		platform: undefined,
		isDataRequest: false,
		isSubRequest: false,
		isRemoteRequest: false,
		cookies: {
			get: (name: string) => cookies[name],
			getAll: () => Object.entries(cookies).map(([name, value]) => ({ name, value })),
			set: () => {},
			delete: () => {},
			serialize: () => ''
		},
		fetch: () => Promise.reject(new Error('the rig fetches nothing')),
		getClientAddress: () => '127.0.0.1',
		setHeaders: () => {}
	} as unknown as RequestEvent;
}

type Flags = ReturnType<typeof defineFlags> & {
	flag(n: string, w: Record<string, number>): object;
	decisions(e: { request: Request }, m: Record<string, object>): Promise<Record<string, Decision>>;
};

/** One request of the code's: its event, its held render and what its reads and answer showed. */
class Live {
	readonly event: RequestEvent;
	readonly ck: { vid: string | undefined; s: string };
	readonly #release: (r: Response) => void;
	readonly served: Promise<Response>;
	vid: string | undefined;
	p = NONE;
	s = NONE;
	n = 0;
	readonly seen = new Set<string>();
	lines: Record<string, string> | null = null;

	constructor(rig: Rig, jar: { vid: string | undefined; og_a: string | undefined }) {
		const cookies: Record<string, string> = {};
		if (jar.vid !== undefined) cookies['og-vid'] = jar.vid;
		if (jar.og_a !== undefined) cookies['og-a'] = jar.og_a;
		const header = Object.entries(cookies)
			.map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
			.join('; ');
		const request = new Request('https://example.com/', {
			headers: header ? { cookie: header } : {}
		});
		this.event = event_of(request, cookies);
		this.ck = { vid: jar.vid, s: entry_of(jar.og_a) };
		const gate = Promise.withResolvers<Response>();
		this.#release = gate.resolve;
		this.served = Promise.resolve(rig.handle({ event: this.event, resolve: () => gate.promise }));
	}

	async end(answered: Response): Promise<void> {
		this.#release(answered);
		await (await this.served).text();
	}
}

/** The sticky entry of `s` an `og-a` value holds, or none. */
function entry_of(og_a: string | undefined): string {
	const got = decode(og_a, [SECRET]);
	return got.state === 'ok' ? (got.entries.get('s')?.variant ?? NONE) : NONE;
}

class Rig {
	readonly flags: Flags;
	readonly p: object;
	readonly s: object;
	readonly handle: ReturnType<typeof handle>;
	/** What the vendor answers when it is asked. */
	v = 'a';
	readonly jar: { vid: string | undefined; og_a: string | undefined } = {
		vid: undefined,
		og_a: undefined
	};
	readonly live: Live[] = [];

	constructor() {
		const vendor = defineAdapter({
			name: 'vendor',
			decide: {
				local: true,
				needs: 'none',
				handles: ['s'],
				run: (queries: readonly Query[]) => Object.fromEntries(queries.map((q) => [q.name, this.v]))
			}
		});
		this.flags = defineFlags({
			id: 'race',
			adapters: [stored({ secret: [SECRET] }), vendor]
		}) as unknown as Flags;
		this.p = this.flags.flag('p', { a: 1, b: 1 });
		this.s = this.flags.flag('s', { a: 1, b: 1 });
		instance_of(this.flags).set_members_loader(async () => ({ modules: {} }));
		MINTS.program = decl_of(this.p).program!;
		MINTS.count = 0;
		this.handle = handle({ vary: { owners: [this.flags.owner] } });
	}

	async step(step: Step): Promise<void> {
		switch (step.kind) {
			case 'send':
				this.live[step.r] = new Live(this, { ...this.jar });
				break;
			case 'read': {
				const q = this.live[step.r]!;
				this.v = step.v;
				const d = await this.flags.decisions(q.event, { p: this.p, s: this.s });
				q.p = d.p!.variant;
				q.s = d.s!.variant;
				q.n++;
				q.seen.add(`${q.p}/${q.s}`);
				const app = instance_of(this.flags).app;
				q.vid = app.unobserved(() => app.browserId(q.event.request));
				break;
			}
			case 'answer': {
				const q = this.live[step.r]!;
				const out = answerNow(
					q.event,
					new Response('', { headers: { 'cache-control': 'private, no-store' } })
				);
				q.lines = {};
				for (const line of out.headers.getSetCookie()) {
					const pair = line.split(';', 1)[0]!;
					const eq = pair.indexOf('=');
					q.lines[pair.slice(0, eq)] = decodeURIComponent(pair.slice(eq + 1));
				}
				await q.end(out);
				break;
			}
			case 'receive': {
				const lines = this.live[step.r]!.lines!;
				if (lines['og-vid'] !== undefined) this.jar.vid = lines['og-vid'];
				if (lines['og-a'] !== undefined) this.jar.og_a = lines['og-a'];
				break;
			}
		}
		await flush();
	}
}

/** The ids core mints, the rig's: the k-th one's pure arm of `p` is `hash(k)`. */
const MINTS: { program: NonNullable<ReturnType<typeof decl_of>['program']> | null; count: number } =
	{
		program: null,
		count: 0
	};
const IDS: string[] = [];
const ID_OF = new Map<string, number>();

/** The k-th id the rig gives core (1-based), as `randomUUID` gives it. */
function minted(k: number): string {
	while (IDS.length < k) {
		const want = hash(IDS.length + 1);
		const head = (IDS.length + 1).toString(16).padStart(8, '0');
		for (let n = 0; ; n++) {
			const id = `${head}-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
			if (decidePure(MINTS.program!, id.replace(/-/g, ''), Date.now()) !== want) continue;
			IDS.push(id);
			ID_OF.set(id.replace(/-/g, ''), IDS.length);
			break;
		}
	}
	return IDS[k - 1]!;
}

/** The design id an `og-vid` stands for: 0 for none, -1 for one the rig never gave. */
const design_id = (vid: string | undefined) => (vid === undefined ? 0 : (ID_OF.get(vid) ?? -1));

type Step =
	| { kind: 'send' | 'answer' | 'receive'; r: number }
	| { kind: 'read'; r: number; v: string };

function step_of(s: State, t: State): Step {
	for (let r = 0; r < t.req.length; r++) {
		const a = s.req[r]!;
		const b = t.req[r]!;
		if (a.ph !== b.ph)
			return {
				kind: b.ph === 'sent' ? 'send' : b.ph === 'answered' ? 'answer' : 'receive',
				r
			};
		if (a.n !== b.n) return { kind: 'read', r, v: b.s };
	}
	throw new Error('formal: a step of FirstVisitRace that changes no request');
}

function differs(rig: Rig, t: State): string | null {
	if (MINTS.count !== t.mints) return `core minted ${MINTS.count} ids, the design ${t.mints}`;
	const jar = { vid: design_id(rig.jar.vid), s: entry_of(rig.jar.og_a) };
	if (jar.vid !== t.jar.vid || jar.s !== t.jar.s)
		return `the jar holds ${JSON.stringify(jar)}, the design's ${JSON.stringify(t.jar)}`;
	for (let r = 0; r < t.req.length; r++) {
		const w = t.req[r]!;
		const q = rig.live[r];
		if (w.ph === 'new') continue;
		const at = `request ${r + 1}`;
		const ck = { vid: design_id(q!.ck.vid), s: q!.ck.s };
		if (ck.vid !== w.ck.vid || ck.s !== w.ck.s)
			return `${at} carried ${JSON.stringify(ck)}, the design's ${JSON.stringify(w.ck)}`;
		if (q!.n !== w.n) return `${at} read ${q!.n} times, the design's ${w.n}`;
		if (w.n === 0) continue;
		if (design_id(q!.vid) !== w.vid) return `${at}'s id is ${q!.vid}, the design's ${w.vid}`;
		if (q!.p !== w.p || q!.s !== w.s)
			return `${at} decided p ${q!.p} and s ${q!.s}, the design's ${w.p} and ${w.s}`;
		const seen = [...q!.seen].sort();
		const want = w.seen.map((x) => `${x.p}/${x.s}`).sort();
		if (JSON.stringify(seen) !== JSON.stringify(want))
			return `${at} rendered ${seen.join(', ')}, the design's ${want.join(', ')}`;
		if (w.ph === 'sent') continue;
		const lv = design_id(q!.lines!['og-vid']);
		const ls = entry_of(q!.lines!['og-a']);
		const said_s = q!.lines!['og-a'] === undefined ? NONE : ls;
		if (lv !== w.lv || said_s !== w.ls)
			return `${at}'s answer persisted og-vid ${lv} and s ${said_s}, the design's ${w.lv} and ${w.ls}`;
	}
	return null;
}

async function walk(plan: Plan, path: number[]): Promise<string | null> {
	const rig = new Rig();
	const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
	try {
		const first = plan.states[path[0]!]!;
		const d0 = differs(rig, first);
		if (d0) return `at the start: ${d0}`;
		for (let i = 1; i < path.length; i++) {
			const s = plan.states[path[i - 1]!]!;
			const t = plan.states[path[i]!]!;
			const step = step_of(s, t);
			await rig.step(step);
			const d = differs(rig, t);
			if (d !== null) return `step ${i}, ${JSON.stringify(step)}: ${d}`;
		}
		return null;
	} finally {
		warn.mockRestore();
		for (const q of rig.live) {
			if (q === undefined || q.lines !== null) continue;
			await q.end(new Response('', { headers: { 'cache-control': 'private, no-store' } }));
		}
	}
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
					(x, i) =>
						`  ${i + 1}. ${JSON.stringify(step_of(plan.states[path[i]!]!, plan.states[x]!))}`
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

let spy: { mockRestore(): void } | null = null;

/** Gives core the rig's ids: a `randomUUID` asked from core's browser id mint returns the next one
 *  (a chain id or any other keeps a random one). */
export function rig_setup(): void {
	const real = globalThis.crypto.randomUUID.bind(globalThis.crypto);
	spy = vi.spyOn(globalThis.crypto, 'randomUUID').mockImplementation(() => {
		const frames = (new Error().stack ?? '').split('\n');
		const at = frames.findIndex((f) => /[\\/]ports[\\/]uuid\.ts/.test(f));
		if (at !== -1 && /\bbrowser_id\b/.test(frames[at + 1] ?? '')) {
			MINTS.count++;
			return minted(MINTS.count) as ReturnType<Crypto['randomUUID']>;
		}
		return real();
	});
}

export function rig_teardown(): void {
	spy?.mockRestore();
	spy = null;
}
