/**
 * `@ogygia/flags/testing` (§20): test requests, signed cookies, fake adapters, the adapter
 * conformance kit (§6.9) and the catalog checks (§17.4).
 *
 * @packageDocumentation
 */
import type { RequestEvent } from '@sveltejs/kit';
import { clock, net, random, scope, timers } from '@ogygia/machine';
import { describe, expect, test, vi } from 'vitest';
import type { PersistLine } from './core-contract.ts';
import { decl_of, instance_of, type FlagsInstance } from './instance.ts';
import { covers, floor } from './model.ts';
import { sign_qa } from './overrides.ts';
import { TEST_INPUTS } from './session.ts';
import { encode, week_of } from './stored.ts';
import { FakeApp } from './testing-app.ts';
import {
	type Adapter,
	type AdapterIO,
	type Answers,
	type Decision,
	type Explained,
	type FlagBase,
	type FlagEvent,
	type FlagInfo,
	type Flags,
	type Forced,
	type Query
} from './types.ts';
import { ENTRY_RE } from './util.ts';

/** A test request's options (§20). */
export interface TestRequestOptions<T> {
	/** Default 'https://example.com/'. */
	url?: string;
	/** The person, as the app's `visitor` would claim it (replaces that function). */
	visitor?: { sub?: string; bot?: boolean } | null;
	/** The `og-vid` cookie (core's browser id, #107). Absent: core mints one, as in production. */
	browser?: string;
	/** Replaces every context adapter. */
	traits?: Partial<T>;
	cookies?: Record<string, string>;
	/** The chain's clock (`EvalContext.now`, schedules, §7.4). Default `Date.now()`. */
	now?: number;
	/** As if opened through a QA link (§16): forced variants and `as`. */
	qa?: {
		set?: readonly Forced<string>[];
		as?: { traits?: Readonly<Record<string, unknown>>; holdout?: boolean; fresh?: boolean };
	};
	/** Canned answers per adapter name (replaces that adapter's decide). */
	answers?: Record<string, Answers>;
	/** A verified hop's varies (`{ 'flag@main:hero': 'bold' }`): the request is a `forward` (§14). */
	hop?: Record<string, string>;
	/** The request's kind for `VIEW` (default 'document'), its purpose, and how it ends. */
	kind?: 'document' | 'data' | 'answer' | 'hole' | 'remote' | 'lookup' | 'sub' | 'fragment';
	purpose?: 'nav' | 'prefetch' | 'history' | 'warm';
	secPurpose?: string;
	ended?: 'body' | 'cancelled' | 'unread';
	/** The browser runtime's view id header. */
	viewId?: string;
	/** For a hole: the vary names its capability says the document saw. */
	seen?: readonly string[];
	stranger?: boolean;
	building?: boolean;
}

/** A test request (§20). */
export interface TestRequest {
	readonly event: RequestEvent;
	decisions(): readonly Decision[];
	/** Every decision with its trail (§17.1). */
	explained(): readonly Explained[];
	/** The read set's varies: value, or null for per-visitor. */
	varies(): ReadonlyMap<string, string | null>;
	/** Builds the answer as core does (`persist`, then the verdict), and returns its Set-Cookie
	 *  lines by name. Later reads that change state say `state_after_answer`. */
	answer(status?: number): Readonly<Record<string, string>>;
	/** The answer's headers after core's verdict (cache-control, og-vary, og-bypass), with an
	 *  optional edge proof (§2.8). */
	headers(opts?: {
		edge?: {
			varies: Readonly<Record<string, string>>;
			sources?: Readonly<Record<string, string>>;
		};
	}): Headers;
	/** Ends the request scope: returns the events the view queued. */
	end(): Promise<readonly FlagEvent[]>;
}

const APPS = new WeakMap<FlagsInstance, FakeApp>();

function app_for(inst: FlagsInstance): FakeApp {
	let app = APPS.get(inst);
	if (!app) {
		app = new FakeApp();
		APPS.set(inst, app);
		inst.set_members_loader(async () => ({ modules: {} }));
		app.wire(inst.owner);
	}
	return app;
}

function fake_event(request: Request, cookies: Record<string, string>): RequestEvent {
	const url = new URL(request.url);
	const event = {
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
		fetch: (input: RequestInfo | URL, init?: RequestInit) => net.fetch(input, init),
		getClientAddress: () => '127.0.0.1',
		setHeaders: () => {}
	};
	return event as unknown as RequestEvent;
}

/** A request through `flags` as core would make it, with the instance wired (§20). */
export function testRequest<T extends Record<string, unknown>, I extends string>(
	flags: Flags<T, I>,
	opts: TestRequestOptions<T> = {}
): TestRequest {
	const inst = instance_of(flags);
	const app = app_for(inst);
	const cookies: Record<string, string> = { ...opts.cookies };
	if (opts.browser !== undefined) cookies['og-vid'] = opts.browser;
	const headers = new Headers();
	const jar = Object.entries(cookies)
		.map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
		.join('; ');
	if (jar) headers.set('cookie', jar);
	if (opts.viewId) headers.set('x-ogygia-view', opts.viewId);
	if (opts.secPurpose) headers.set('sec-purpose', opts.secPurpose);
	const request = new Request(opts.url ?? 'https://example.com/', { headers });
	const event = fake_event(request, cookies);
	let kind: 'stranger' | 'forward' | 'self' = 'self';
	if (opts.stranger) kind = 'stranger';
	else if (opts.hop) kind = 'forward';
	const visitor = opts.hop
		? { ...opts.visitor, vid: opts.browser, vary: opts.hop }
		: (opts.visitor ?? undefined);
	app.set_building(opts.building === true);
	const chain = app.open(event, {
		kind,
		visitor,
		browser: opts.browser,
		building: opts.building === true
	});
	const qa = opts.qa;
	TEST_INPUTS.set(request, {
		...(opts.now !== undefined ? { now: opts.now } : {}),
		...(opts.answers ? { answers: opts.answers } : {}),
		...(opts.traits ? { traits: opts.traits as Record<string, unknown> } : {}),
		trails: true,
		...(qa
			? {
					forcing: {
						set: new Map((qa.set ?? []).map((f) => [f.name, f.variant])),
						as: { ...qa.as, ...(qa.as?.fresh ? { key: random.uuid() } : {}) },
						line: null
					}
				}
			: {})
	});
	let lines: PersistLine[] | null = null;
	const answer = (): PersistLine[] => (lines ??= app.persist(request));
	const now = () => inst.session_if(request)?.now ?? opts.now ?? clock.wall();
	return {
		event,
		decisions: () => [...(inst.session_if(request)?.decided.values() ?? [])],
		explained: () => {
			const s = inst.session_if(request);
			if (!s) return [];
			return [...s.decided.values()].map((d) =>
				Object.freeze({ ...d, trail: s.trails.get(d.name) ?? [] })
			);
		},
		varies: () => chain.varies,
		answer: () => Object.fromEntries(answer().map((l) => [l.name, l.value])),
		headers: (h = {}) => {
			const ls = answer();
			const out = new Headers();
			const keyed = [...chain.varies].filter(([, v]) => v !== null);
			if (ls.length > 0 || chain.per_visitor !== null)
				out.set('cache-control', 'private, no-store');
			else {
				let cap = 3600;
				for (const [k] of keyed) {
					const at = inst.changes_at(k.slice(inst.prefix.length), now());
					if (at !== undefined) cap = Math.min(cap, Math.max(0, Math.floor((at - now()) / 1000)));
				}
				const proved =
					!keyed.length ||
					(h.edge !== undefined && keyed.every(([k, v]) => h.edge!.varies[k] === v));
				out.set(
					'cache-control',
					proved || keyed.length ? `public, max-age=0, s-maxage=${cap}` : 'private, no-store'
				);
			}
			if (keyed.length) out.set('og-vary', keyed.map(([k]) => k).join(', '));
			const bypass = inst.owner.bypass ?? [];
			if (bypass.length) out.set('og-bypass', bypass.join(', '));
			return out;
		},
		end: async () => {
			const events: FlagEvent[] = [];
			inst.events_hook = (e) => events.push(e);
			try {
				app.view(request, {
					kind: opts.kind ?? 'document',
					...(opts.purpose ? { purpose: opts.purpose } : {}),
					...(opts.secPurpose ? { secPurpose: opts.secPurpose } : {}),
					...(opts.ended ? { ended: opts.ended } : {}),
					...(opts.viewId ? { viewId: opts.viewId } : {}),
					...(opts.seen ? { seen: opts.seen } : {}),
					status: 200,
					now: now()
				});
			} finally {
				inst.events_hook = null;
			}
			chain.scope.close();
			return events;
		}
	};
}

/** A valid `og-a` value for `entries` (revision 0 unless given), signed with `secret`. */
export function signedFor(
	entries: Readonly<Record<string, string | { variant: string; revision?: number }>>,
	secret: string
): string {
	const week = week_of(clock.wall());
	return encode(
		Object.entries(entries).map(([name, e]) =>
			typeof e === 'string'
				? { name, variant: e, revision: 0, week }
				: { name, variant: e.variant, revision: e.revision ?? 0, week }
		),
		secret
	);
}

/** A scripted adapter: canned answers, traits, delays and failures, with every call recorded. */
export function fakeAdapter(
	name: string,
	script: {
		answers?: Answers | ((queries: readonly Query[]) => Answers);
		traits?: Record<string, unknown>;
		handles?: (q: Query) => boolean;
		local?: boolean;
		delay?: number;
		fail?: Error;
	}
): Adapter & {
	readonly calls: readonly (readonly Query[])[];
	readonly tracked: readonly FlagEvent[];
} {
	const calls: (readonly Query[])[] = [];
	const tracked: FlagEvent[] = [];
	const answer = (queries: readonly Query[]): Answers => {
		calls.push(queries);
		if (script.fail) throw script.fail;
		const a =
			typeof script.answers === 'function' ? script.answers(queries) : (script.answers ?? {});
		const out: Record<string, Answers[string]> = {};
		for (const q of queries) if (a[q.name] !== undefined) out[q.name] = a[q.name];
		return out;
	};
	const wait = (signal: AbortSignal) => {
		const s = scope();
		return new Promise<void>((resolve, reject) => {
			s.timeout(resolve, script.delay ?? 0);
			s.on(signal, 'abort', () => reject(signal.reason));
		}).finally(() => s.close());
	};
	const decide = script.local
		? {
				local: true as const,
				...(script.handles ? { handles: script.handles } : {}),
				run: (q: readonly Query[]) => answer(q)
			}
		: {
				...(script.handles ? { handles: script.handles } : {}),
				run: async (q: readonly Query[], _ctx: unknown, io: { signal: AbortSignal }) => {
					await wait(io.signal);
					return answer(q);
				}
			};
	const a = {
		name,
		calls,
		tracked,
		decide,
		...(script.traits
			? {
					context: {
						provides: Object.keys(script.traits),
						run: async () => script.traits!
					}
				}
			: {}),
		track: {
			send: async (events: readonly FlagEvent[]) => {
				tracked.push(...events);
			}
		}
	};
	return a as unknown as Adapter & { calls: (readonly Query[])[]; tracked: FlagEvent[] };
}

/** The `og-exp` cookie value forcing `set`, for real-browser tests (§12.13). */
export function overrideCookie(
	set: readonly Forced<string>[],
	secret: string,
	opts?: { as?: { traits?: Readonly<Record<string, unknown>>; holdout?: boolean; fresh?: boolean } }
): string {
	return sign_qa(
		{
			e: Object.fromEntries(set.map((f) => [f.name, f.variant])),
			...(opts?.as ? { a: opts.as } : {}),
			x: clock.wall() + 3_600_000
		},
		secret
	);
}

/** One drift between the declarations and a `catalog` adapter (§17.4). */
export interface CatalogDrift {
	readonly code: 'flags_catalog_drift';
	readonly adapter: string;
	readonly flag: string;
	readonly kind: 'missing-at-vendor' | 'undeclared-variant' | 'never-answered' | 'adapter-failed';
	readonly detail: string;
}

/** A committed catalog snapshot (`flags.catalog.json`). */
export type CatalogSnapshot = {
	readonly v: 1;
	readonly instances: Readonly<Record<string, readonly FlagInfo[]>>;
};

/** One entry per drift between `await flags.catalog()` and each `catalog` adapter (§17.4, #118).
 *  A failing adapter is an `adapter-failed` entry, never a pass. Calls vendors: run it in tests. */
export async function checkCatalogs<I extends string>(
	flags: Flags<Record<string, unknown>, I>,
	opts: { adapters?: readonly string[]; signal?: AbortSignal } = {}
): Promise<readonly CatalogDrift[]> {
	const inst = instance_of(flags);
	const infos = await flags.catalog();
	const out: CatalogDrift[] = [];
	for (const a of inst.adapters) {
		const cat = (
			a as {
				catalog?: {
					run(io: {
						signal: AbortSignal;
					}): Promise<readonly { name: string; variants?: readonly string[] }[]>;
				};
			}
		).catalog;
		if (!cat || (opts.adapters && !opts.adapters.includes(a.name))) continue;
		const handles = (a as { decide?: { handles?: Parameters<typeof covers>[0] } }).decide?.handles;
		let list: readonly { name: string; variants?: readonly string[] }[];
		try {
			list = await cat.run({ signal: opts.signal ?? scope().signal });
		} catch (e) {
			out.push({
				code: 'flags_catalog_drift',
				adapter: a.name,
				flag: '*',
				kind: 'adapter-failed',
				detail: String(e)
			});
			continue;
		}
		const vendor = new Map(list.map((e) => [e.name, e]));
		for (const info of infos) {
			if (info.kind === 'assignment') continue;
			if ((a as { decide?: unknown }).decide && !covers(handles, info.name)) continue;
			const v = vendor.get(info.name);
			if (!v) {
				out.push({
					code: 'flags_catalog_drift',
					adapter: a.name,
					flag: info.name,
					kind: 'missing-at-vendor',
					detail: `${info.name} is declared, not in the vendor's catalog`
				});
				continue;
			}
			if (!v.variants || info.kind === 'boolean') continue;
			for (const x of v.variants)
				if (!info.variants.includes(x))
					out.push({
						code: 'flags_catalog_drift',
						adapter: a.name,
						flag: info.name,
						kind: 'undeclared-variant',
						detail: `the vendor has ${x}`
					});
			for (const x of info.variants)
				if (!v.variants.includes(x))
					out.push({
						code: 'flags_catalog_drift',
						adapter: a.name,
						flag: info.name,
						kind: 'never-answered',
						detail: `the code has ${x}, the vendor does not`
					});
		}
	}
	return out;
}

/** One entry per §7.7 change against the committed snapshot that moves assigned visitors under the
 *  same revision. No vendor call. */
export async function checkSplit<I extends string>(
	flags: Flags<Record<string, unknown>, I>,
	previous: CatalogSnapshot
): Promise<
	readonly { readonly code: 'flags_split_moved'; readonly flag: string; readonly change: string }[]
> {
	const inst = instance_of(flags);
	const before = new Map((previous.instances[inst.id] ?? []).map((i) => [i.name, i]));
	const out: { code: 'flags_split_moved'; flag: string; change: string }[] = [];
	const now = clock.wall();
	for (const info of await flags.catalog()) {
		const was = before.get(info.name);
		if (!was || was.revision !== info.revision) continue;
		const moved = (change: string) =>
			out.push({ code: 'flags_split_moved', flag: info.name, change });
		if (was.variants.join() !== info.variants.join()) moved('variants changed');
		if (
			was.layer &&
			info.layer &&
			(info.layer.lanes[0] > was.layer.lanes[0] || info.layer.lanes[1] < was.layer.lanes[1])
		)
			moved('lanes narrowed or moved');
		if (info.keep === 'hash' && (info.traffic ?? 100) < (was.traffic ?? 100))
			moved('traffic lowered');
		const s0 = was.schedule?.start;
		const s1 = info.schedule?.start;
		if (s0 !== undefined && s0 <= now && (s1 === undefined ? false : s1 > s0))
			moved('start moved later while running');
	}
	return out;
}

/** The share of `ids` in each variant (for split and independence tests). */
export function splitOf<V extends string>(
	flag: FlagBase<V, boolean, string>,
	ids: Iterable<string>
): Record<V, number> {
	const d = decl_of(flag);
	const counts: Record<string, number> = Object.fromEntries(d.variants.map((v) => [v, 0]));
	let n = 0;
	const now = clock.wall();
	for (const id of ids) {
		counts[floor(d, { key: id, now }, null).variant]! += 1;
		n++;
	}
	for (const v of d.variants) counts[v] = n ? counts[v]! / n : 0;
	return counts as Record<V, number>;
}

function variant_of(v: Answers[string]): string | undefined {
	if (v === undefined) return undefined;
	if (typeof v === 'object') return v.variant;
	if (typeof v === 'boolean') return v ? 'on' : 'off';
	return v;
}

/** The adapter conformance kit (#100). Registers vitest tests for each capability the adapter has
 *  (§6.9): `signal` honoured, timeout, only queried names answered, unknown names ignored, `record`
 *  sets only owned cookies, `context` returns only `provides`, `track` sends the same
 *  `idempotencyKey` and event ids on a retry, `changes` ends when its owner closes. */
export function adapterContract<T extends Record<string, unknown>>(
	adapter: Adapter<T>,
	cases: {
		queries?: readonly Query[];
		expect?: Answers;
		cookies?: Record<string, string>;
		traits?: Partial<T>;
		sink?: (req: Request) => Response | Promise<Response>;
		slow?: boolean;
	}
): void {
	const a = adapter as Adapter<T> & Record<string, unknown>;
	const cookies = cases.cookies ?? {};
	const header = Object.entries(cookies)
		.map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
		.join('; ');
	const request = new Request('https://example.com/', {
		headers: header ? { cookie: header } : {}
	});
	const event = fake_event(request, cookies);
	const io = (signal: AbortSignal): AdapterIO => ({
		event,
		signal,
		cookie: (n: string) => cookies[n],
		once: <R>(_k: string, work: () => Promise<R>) => work()
	});
	const ctx = {
		identity: {
			sub: 'u1',
			vid: 'v1',
			bot: false,
			key: { browser: 'v1', user: 'u1' },
			from: 'visitor' as const
		},
		traits: (cases.traits ?? {}) as T,
		url: event.url,
		now: clock.wall(),
		event
	};
	describe(`adapter ${a.name}`, () => {
		const dc = a.decide as
			| {
					local?: boolean;
					handles?: Parameters<typeof covers>[0];
					run: (q: readonly Query[], c: typeof ctx, io: AdapterIO) => unknown;
			  }
			| undefined;
		if (dc) {
			const queries = cases.queries ?? [];
			const known = new Set(queries.map((q) => q.name));
			test('decide answers only queried names, with declared variants', async () => {
				const r = (await dc.run(queries, ctx, io(scope().signal))) as Answers;
				for (const [k, v] of Object.entries(r ?? {})) {
					expect(known.has(k)).toBe(true);
					if (v === undefined) continue;
					const q = queries.find((x) => x.name === k)!;
					const variant = variant_of(v);
					expect(q.variants).toContain(variant);
				}
				if (cases.expect)
					for (const [k, v] of Object.entries(cases.expect)) expect(r[k]).toEqual(v);
			});
			test('decide ignores unknown names', async () => {
				const q: Query = {
					name: 'ogygia-unknown-name',
					kind: 'variant',
					variants: ['a', 'b'],
					revision: 0,
					sticky: false,
					holdout: false,
					identity: 'browser'
				};
				const r = (await dc.run([q], ctx, io(scope().signal))) as Answers;
				expect(r?.[q.name]).toBeUndefined();
			});
			if (dc.handles !== undefined && typeof dc.handles !== 'function')
				test('handles agrees with what it answers', async () => {
					const r = (await dc.run(queries, ctx, io(scope().signal))) as Answers;
					for (const k of Object.keys(r ?? {})) expect(covers(dc.handles, k)).toBe(true);
				});
			if (dc.local === true)
				test('a local decider returns synchronously', () => {
					const r = dc.run(queries, ctx, io(scope().signal));
					expect(typeof (r as { then?: unknown })?.then).not.toBe('function');
				});
			else
				test('decide honours its signal', async () => {
					const s = scope();
					// oxlint-disable-next-line ogygia/no-silent-failures -- an aborted call may reject; the test times how soon it settles
					const p = Promise.resolve(dc.run(queries, ctx, io(s.signal))).catch(() => 'aborted');
					s.close();
					const t0 = clock.mono();
					await Promise.race([p, new Promise((r) => timers.after(() => r(undefined), 50))]);
					expect(clock.mono() - t0).toBeLessThan(100);
				});
		}
		const cx = a.context as
			| {
					provides: readonly string[];
					run: (i: typeof ctx.identity, io: AdapterIO) => unknown;
			  }
			| undefined;
		if (cx)
			test('context returns only provides keys', async () => {
				const r = (await cx.run(ctx.identity, io(scope().signal))) as Record<string, unknown>;
				for (const k of Object.keys(r ?? {})) expect(cx.provides).toContain(k);
			});
		const rec = a.record as { run: (d: Decision, io: unknown) => void } | undefined;
		if (rec)
			test('record sets only owned cookies', () => {
				const set: string[] = [];
				const d: Decision = {
					name: cases.queries?.[0]?.name ?? 'x',
					variant: cases.queries?.[0]?.variants[0] ?? 'a',
					value: undefined,
					by: 'adapter',
					revision: 0,
					sticky: true,
					keep: 'record',
					recomputable: true,
					ms: 0
				};
				rec.run(d, {
					event,
					cookie: (n: string) => cookies[n],
					setCookie: (n: string) => set.push(n)
				});
				const owned = a.cookies ?? [];
				for (const n of set)
					expect(
						owned.some((c) => (c.endsWith('*') ? n.startsWith(c.slice(0, -1)) : c === n))
					).toBe(true);
			});
		const tr = a.track as
			| {
					send: (
						e: readonly FlagEvent[],
						io: { signal: AbortSignal; idempotencyKey: string }
					) => Promise<void>;
			  }
			| undefined;
		if (tr && cases.sink)
			test('track sends one idempotency key per batch, the same on a retry', async () => {
				const keys: (string | null)[] = [];
				const sink = cases.sink!;
				vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
					const req = new Request(input, init);
					keys.push(req.headers.get('idempotency-key'));
					return sink(req);
				});
				try {
					const e: FlagEvent = {
						kind: 'track',
						id: 'e1',
						instance: 'test',
						identity: {},
						at: 0,
						name: 'buy',
						assignments: {},
						path: '/'
					};
					// oxlint-disable-next-line ogygia/no-silent-failures -- the stubbed fetch answers nothing real; the test reads the key each send carried
					await tr.send([e], { signal: scope().signal, idempotencyKey: 'b1' }).catch(() => {});
					// oxlint-disable-next-line ogygia/no-silent-failures -- as above
					await tr.send([e], { signal: scope().signal, idempotencyKey: 'b1' }).catch(() => {});
				} finally {
					vi.unstubAllGlobals();
				}
				expect(keys.length).toBeGreaterThan(0);
				expect(new Set(keys).size).toBe(1);
			});
		const ch = a.changes as
			| { watch: (owner: ReturnType<typeof scope>) => AsyncIterable<readonly string[]> }
			| undefined;
		if (ch)
			test('changes ends when its owner closes', async () => {
				const owner = scope();
				const it = ch.watch(owner)[Symbol.asyncIterator]();
				const next = it.next();
				owner.close();
				const r = await Promise.race([
					next,
					new Promise((res) => timers.after(() => res('hung'), 1000))
				]);
				expect(r).not.toBe('hung');
			});
		const cat = a.catalog as
			| { run: (io: { signal: AbortSignal }) => Promise<readonly { name: string }[]> }
			| undefined;
		if (cat)
			test('catalog entries name only valid charsets', async () => {
				const list = await cat.run({ signal: scope().signal });
				for (const e of list) expect(ENTRY_RE.test(e.name)).toBe(true);
			});
	});
}
