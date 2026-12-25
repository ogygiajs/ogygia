/**
 * THE DEPLOY THAW RIG (internal/notes/FORMAL.md, "Rigs"): the real `deploy_thaw_check` and its
 * `deploy thaw` machine, with `broadcast_thaw` over the outbox of deploy notices, driven along every
 * step of the design DeployThaw (internal/formal/designs/DeployThaw.tla).
 *
 * The app is a real federation with two peers, `p1` and `p2`: one that exposes a table (a
 * producer), or one that exposes nothing, as the walk's first state says. A request is a call of
 * `deploy_thaw_check`. The store is postrender's own `lastBuild`, its deploy check, over a memory
 * store whose build marker holds the build before, this build, or none, as the walk's first state
 * says: each call is held until the design's step runs postrender's check, with the store
 * answering, every store call failing, every call after the marker's read failing (its evict, or
 * its write), or the marker's write landing and then throwing (as the design's marker and read say,
 * #2853). A newer build deploying is the rig writing that build's name in the marker, as its
 * instance would, and the store losing its record is the rig evicting the marker. Each peer's
 * send is the outbox's `put`, held until the design's step ends it taken
 * (`true`) or given up after its tries (`false`): the outbox's own tries are the ThawNotices rig's.
 * The clock is the rig's: the wait after a try passes by moving it to 30 s after the check that
 * left the thaw to be tried again ended.
 *
 * After each step the code's microtasks run out, and the rig compares (after the code's own next
 * step instead, where the design takes one that no input starts: it is the same run of microtasks) the machine's state and the
 * thaw it owes (its peers and rounds, heard through `observe()`), the store's calls and whether one is out, the build the store's marker holds, each peer's sends and whether one is out, the notice ids
 * sent, whether the first request's promise settled, and each `federation_deploy_thaw_undelivered`
 * and the peers it names (and `plugin_hook_failed` once for each store that threw, and
 * `postrender_store_failed` and `postrender_tag_evict_failed` at most once each for each), with the
 * design. A request that changes nothing in the design is made after each step too: while the
 * check runs, it must get that check's own promise; done, or a millisecond before the wait passed,
 * it must start nothing. Any other message is a difference.
 */
import { vi } from 'vitest';
import { version } from '$app/env';
import { clock, observe } from '@ogygia/machine';
import { startPlugin } from '@ogygia/core/plugin/testing';
import { register_hooks } from '../../core/src/plugin/hooks.ts';
import { deploy_thaws, federate } from '../src/federate.ts';
import { current_federation, set_federation } from '../src/registry.ts';
import { deploy_thaw_check, reset_deploy_thaw_for_tests } from '../src/serve.ts';
import fed_server from '../src/server.ts';
import type { Federation } from '../src/types.ts';
import { INTERNALS, postrender, type Internals } from '../../postrender/src/postrender.ts';
import { memory } from '../../postrender/src/backends/memory.ts';
import { MARKER_KEY, read_marker, snapshot_key, written_key } from '../../postrender/src/deploy.ts';
import { build_tag } from '../../postrender/src/tags.ts';
import { mtls } from '../../postrender/src/mtls.ts';
import type { EdgeTarget, PageEntry, VaryEntry } from '../../postrender/src/types.ts';
import { settle, walk_all, type Plan, type State } from '../../machine/test/formal-rig.ts';

export {
	rig_bug_plan,
	rig_clean_plans,
	rig_plan,
	told,
	type Plan
} from '../../machine/test/formal-rig.ts';

startPlugin(fed_server, { name: '@ogygia/federation' });
/** The app the page store is set up with (its stores, its keepAlive). */
const { app: store_app } = startPlugin({}, { name: 'formal-rig-app' });

export const NAME = 'DeployThaw';

/** The wait after a check that left the thaw to be tried again (the docs: "at least 30 seconds
 *  after the last try"). */
const WAIT_MS = 30_000;
const UNDELIVERED = 'federation_deploy_thaw_undelivered';
const STORE_FAILED = 'plugin_hook_failed';
/** What postrender says of a store call that failed: at most once each per store that threw. */
const POSTRENDER_SAYS: readonly string[] = ['postrender_store_failed', 'postrender_evict_failed'];
/** The build before's one page, kept in the store at the deploy: what the snapshot, the evict and
 *  the drain purge are of. */
const OLD_PAGE = { kind: 'page' as const, id: '/old', host: 'app.test' };
/** An edge in front, so the deploy's purges are queued (it purges nothing the rig can see). */
const EDGE: EdgeTarget = {
	name: 'rig-edge',
	caps: {
		nodes: 'put',
		tags: { header: 'cache-tag', max: 100, maxTagBytes: 128, maxHeaderBytes: 8000 },
		purge: { perCall: 100, perSecond: 1000, latencyMs: 1 },
		maxFillMs: 1,
		freshness: 'cache-control',
		stale: { sie: true, swr: 'none' },
		esi: 'none',
		views: 'none',
		prefixPurge: false
	},
	grant: () => ({}),
	purge: async () => {}
};
const PIN = 'ab'.repeat(32);
/** The build each of the design's markers stands for. */
const BUILDS: Readonly<Record<string, string | undefined>> = {
	before: 'the build before',
	this: version,
	newer: 'a newer build',
	none: undefined
};

type S = {
	phase: string;
	stage: string;
	producer: boolean;
	first: string;
	marker: string;
	read: string;
	heard: string;
	answers: number;
	due: boolean;
	owed: string[];
	ids: number;
	rounds: number;
	sends: Record<string, string>;
	named: string[];
	warns: number;
	snap: string;
	old: string;
	drain: boolean;
};

const PEERS = { p1: { origin: 'http://p1.test' }, p2: { origin: 'http://p2.test' } };
federate({ name: 'cms', expose: {} as never, peers: PEERS, open: true });
const producer: Federation = current_federation()!;
federate({ name: 'cms', peers: PEERS });
const consumer: Federation = current_federation()!;
set_federation(null);

/** The deploy thaw machine's state, as `observe()` heard it move, and the thaw it owes (the
 *  peers, and the rounds sent) once a check left it to be tried again. */
let phase = 'unchecked';
let owes: { peers: ReadonlySet<string>; rounds: number } | null = null;
observe((name, _from, to) => {
	if (name !== 'deploy thaw') return;
	phase = to?.kind ?? 'stopped';
	owes = to?.kind === 'unchecked' ? ((to as { owed?: typeof owes }).owed ?? null) : owes;
});

type Kind =
	| 'request'
	| 'newer'
	| 'lost'
	| 'wait'
	| 'not_producer'
	| 'store_answers'
	| 'store_fails'
	| 'took'
	| 'missed'
	| 'round_ends';

/** The step from `s` to `t`, and the peer it is of. */
function step_of(s: S, t: S): { kind: Kind; p: string } {
	if (s.marker !== 'newer' && t.marker === 'newer') return { kind: 'newer', p: '' };
	if (s.marker !== 'none' && t.marker === 'none') return { kind: 'lost', p: '' };
	if (s.phase === 'unchecked' && t.phase === 'checking') return { kind: 'request', p: '' };
	if (!s.due && t.due) return { kind: 'wait', p: '' };
	if (s.stage === 'start') return { kind: 'not_producer', p: '' };
	if (s.stage === 'asking')
		return { kind: t.answers > s.answers ? 'store_answers' : 'store_fails', p: '' };
	for (const p of Object.keys(s.sends))
		if (s.sends[p] === 'out' && t.sends[p] !== 'out')
			return { kind: t.sends[p] === 'took' ? 'took' : 'missed', p };
	return { kind: 'round_ends', p: '' };
}

export const describe_step = (a: State, b: State): string => {
	const s = a as unknown as S;
	const t = b as unknown as S;
	const { kind, p } = step_of(s, t);
	switch (kind) {
		case 'request':
			return 'a federation request starts the check';
		case 'newer':
			return "a newer build's instance moves the store's record to its build";
		case 'lost':
			return 'the store loses its record';
		case 'wait':
			return '30 s pass';
		case 'not_producer':
			return 'the check of an app that exposes nothing ends';
		case 'store_answers':
			return `the store answers ${t.heard}`;
		case 'store_fails':
			return fails_how(s, t) === 'lands_lost'
				? 'the store moves its record to this build, and its answer is lost'
				: fails_how(s, t) === 'after_read'
					? 'the store reads its record, then fails before it writes'
					: 'the store fails to answer';
		case 'took':
			return `${p} takes round ${s.rounds}'s notice`;
		case 'missed':
			return `${p} misses round ${s.rounds}'s notice (given up)`;
		default:
			return `round ${s.rounds} ends`;
	}
};

/** Whether the design has a step of the code's own next that no input of the rig's starts (the
 *  check of an app that exposes nothing ending, a round whose sends all ended ending): the code
 *  takes it in the same run of microtasks as the step before, so the rig compares after it. */
const pending = (t: S): boolean =>
	t.stage === 'start' ||
	(t.stage === 'sending' && Object.values(t.sends).every((v) => v !== 'out'));

type Put = { peer: string; id: string; done: (took: boolean) => void; ended: boolean };
type Ask = { run: () => void };
/** How the store takes postrender's calls in a step: it answers, every call fails, every call
 *  after the marker's read fails, or the marker's write lands and then throws. */
type Mode = 'answers' | 'down' | 'after_read' | 'lands_lost';

/** How the store fails in the design's step from `s` to `t`: where the read is already kept, a
 *  failure before the read and one after it reach the same state, and the rig fails before it. */
function fails_how(s: S, t: S): Mode {
	if (t.marker !== s.marker) return 'lands_lost';
	return s.read === 'unread' && t.read !== 'unread' ? 'after_read' : 'down';
}

/** Walks `path` of `plan`; what differed, or null. */
async function walk(states: S[], path: number[]): Promise<string | null> {
	const walk_states = path.map((i) => states[i]!);
	const first = walk_states[0]!;
	const fed = first.producer ? producer : consumer;
	let now = 0;
	let retry_at = 0;
	const clocks = clock as { mono: () => number };
	const mono = clocks.mono;
	clocks.mono = () => now;
	const said: string[] = [];
	const warn = vi.spyOn(console, 'warn').mockImplementation((...a: unknown[]) => {
		said.push(a.map(String).join(' '));
	});
	const error = vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => {
		said.push(a.map(String).join(' '));
	});
	const asks: Ask[] = [];
	let ask_out: Ask | null = null;
	const backend = memory({ maxBytes: 1 << 20 });
	const before = BUILDS.before!;
	const old_leaf: VaryEntry<PageEntry> = {
		kind: 'leaf',
		varies: [],
		value: { tags: [build_tag(before)] } as unknown as PageEntry,
		build: '',
		host: OLD_PAGE.host,
		read: 0,
		written: 0,
		expires: 8.64e15
	};
	await backend.put('old', old_leaf, { ttl: 8.64e15, id: OLD_PAGE.id, tags: [build_tag(before)] });
	await backend.meta.put(written_key(before), JSON.stringify([OLD_PAGE]), { ttl: 3600 });
	const marker_of = (build: string) => JSON.stringify({ build, previous: null, sources: {} });
	const first_build = BUILDS[first.marker];
	if (first_build !== undefined)
		await backend.meta.put(MARKER_KEY, marker_of(first_build), { ttl: 3600 });
	let mode: Mode = 'answers';
	const down = () => Promise.reject(new Error('formal rig: the store is down'));
	const meta_get = backend.meta.get.bind(backend.meta);
	const meta_put = backend.meta.put.bind(backend.meta);
	const meta_delete = backend.meta.delete.bind(backend.meta);
	const evict = backend.evict.bind(backend);
	backend.meta.get = (key) => (mode === 'down' ? down() : meta_get(key));
	backend.meta.put = async (key, value, o) => {
		if (mode === 'down') return down();
		// (after the read, the snapshot is written; the evict and the marker's write fail)
		if (mode === 'after_read' && key === MARKER_KEY) return down();
		const wrote = await meta_put(key, value, o);
		if (mode === 'lands_lost' && key === MARKER_KEY)
			throw new Error('formal rig: the write landed and its answer was lost');
		return wrote;
	};
	(backend as { evict: typeof evict }).evict = (sel) =>
		mode === 'down' || mode === 'after_read' ? down() : evict(sel);
	const marker_now = async (): Promise<string | undefined> =>
		read_marker(await meta_get(MARKER_KEY))?.build;
	const store = postrender({
		backend,
		edges: [EDGE],
		edgeOrigin: mtls({ pins: [PIN], via: 'socket' }),
		bus: { publish: async () => {}, subscribe: () => {} }
	});
	store.setup!(store_app as never);
	const internals = (store as unknown as { [INTERNALS]: Internals })[INTERNALS];
	let drained = false;
	const purger = internals.purger()!;
	const purge = purger.purge.bind(purger);
	purger.purge = (sel, o) => {
		if ('build' in sel && sel.build === before && o?.drainMs !== undefined) drained = true;
		return purge(sel, o);
	};
	const snap_now = async (): Promise<string> => {
		const raw = await meta_get(snapshot_key(before, 0));
		if (raw === null) return 'none';
		return (JSON.parse(raw) as { id: string }[]).some((l) => l.id === OLD_PAGE.id)
			? 'full'
			: 'empty';
	};
	const old_now = async (): Promise<string> => {
		for await (const _ of backend.keys!(OLD_PAGE.id)) return 'kept';
		return 'evicted';
	};
	const leave = register_hooks({
		lastBuild: (build: string) =>
			new Promise<string | undefined>((resolve, reject) => {
				const a: Ask = {
					run: () => {
						ask_out = null;
						Promise.resolve(store.lastBuild!(build)).then(resolve, reject);
					}
				};
				asks.push(a);
				ask_out = a;
			})
	});
	const puts: Put[] = [];
	const put = vi.spyOn(deploy_thaws, 'put').mockImplementation(
		(item) =>
			new Promise<boolean>((resolve) => {
				const p: Put = {
					peer: item.peer_name,
					id: item.id,
					done: (took) => {
						p.ended = true;
						resolve(took);
					},
					ended: false
				};
				puts.push(p);
			})
	);
	reset_deploy_thaw_for_tests();
	phase = 'unchecked';
	owes = null;
	let run: Promise<void> | null = null;
	let run_settled = false;
	const sent: Record<string, number> = { p1: 0, p2: 0 };
	let store_asked = 0;
	let store_failed = 0;
	try {
		const check = async (t: S): Promise<string | null> => {
			if (phase !== t.phase) return `the machine is ${phase} in the code, ${t.phase} in the design`;
			const marker = await marker_now();
			const snap = await snap_now();
			if (snap !== t.snap)
				return `the snapshot of the build before is ${snap} in the code, ${t.snap} in the design`;
			const old = await old_now();
			if (old !== t.old)
				return `the build before's page is ${old} in the code, ${t.old} in the design`;
			if (drained !== t.drain)
				return `the drain purge is ${drained ? '' : 'not '}queued in the code, ${t.drain ? '' : 'not '}in the design`;
			if (marker !== BUILDS[t.marker])
				return `the store's marker holds ${marker ?? 'nothing'} in the code, ${BUILDS[t.marker] ?? 'nothing'} in the design`;
			if (asks.length !== store_asked)
				return `the store was asked ${asks.length} times in the code, ${store_asked} in the design`;
			if ((ask_out !== null) !== (t.stage === 'asking'))
				return `a store call is ${ask_out !== null ? '' : 'not '}out in the code, ${t.stage === 'asking' ? '' : 'not '}in the design`;
			for (const p of Object.keys(t.sends)) {
				const mine = puts.filter((x) => x.peer === p);
				if (mine.length !== sent[p])
					return `the notice was sent to ${p} ${mine.length} times in the code, ${sent[p]} in the design`;
				const out = mine.some((x) => !x.ended);
				if (out !== (t.sends[p] === 'out'))
					return `a send to ${p} is ${out ? '' : 'not '}out in the code, ${t.sends[p] === 'out' ? '' : 'not '}in the design`;
			}
			if (t.phase === 'unchecked') {
				const peers = owes === null ? '' : [...owes.peers].sort().join(', ');
				const want_peers = [...t.owed].sort().join(', ');
				if (peers !== want_peers)
					return `the thaw is owed to [${peers}] in the code, [${want_peers}] in the design`;
				if (owes !== null && owes.rounds !== t.rounds)
					return `the thaw owed has ${owes.rounds} rounds sent in the code, ${t.rounds} in the design`;
			}
			const ids = new Set(puts.map((x) => x.id)).size;
			if (ids !== t.ids) return `${ids} notice ids were sent in the code, ${t.ids} in the design`;
			if (run !== null && run_settled !== (t.phase !== 'checking'))
				return `the check's promise ${run_settled ? 'settled' : 'is out'} in the code, while the design is ${t.phase}`;
			const warned = said.filter((l) => l.includes(UNDELIVERED));
			if (warned.length !== t.warns)
				return `${UNDELIVERED} was said ${warned.length} times in the code, ${t.warns} in the design`;
			const named = warned.at(-1)?.match(/never reached (.*) \(/)?.[1];
			const want = [...t.named].sort().join(', ');
			if (t.warns > 0 && named !== want)
				return `${UNDELIVERED} named ${named ?? 'nothing'} in the code, ${want} in the design`;
			const failed = said.filter((l) => l.includes(STORE_FAILED)).length;
			if (failed !== store_failed)
				return `${STORE_FAILED} was said ${failed} times in the code, ${store_failed} as the store threw`;
			for (const code of POSTRENDER_SAYS) {
				const times = said.filter((l) => l.includes(code)).length;
				if (times > store_failed)
					return `${code} was said ${times} times in the code, as the store threw ${store_failed} times`;
			}
			const other = said.find(
				(l) =>
					!l.includes(UNDELIVERED) &&
					!l.includes(STORE_FAILED) &&
					!POSTRENDER_SAYS.some((code) => l.includes(code))
			);
			if (other !== undefined) return `the code said ${other}`;
			return null;
		};
		/** A request that changes nothing in the design: what it did that it should not, or null. */
		const idle_request = async (t: S): Promise<string | null> => {
			const before = { asks: asks.length, puts: puts.length, phase };
			const at = now;
			if (t.phase === 'unchecked' && !t.due) now = retry_at - 1;
			const got = deploy_thaw_check(fed);
			await settle();
			now = at;
			if (t.phase === 'checking')
				return got === run ? null : 'a request while the check runs got another promise';
			if (asks.length !== before.asks || puts.length !== before.puts || phase !== before.phase)
				return `a request ${t.phase === 'done' ? 'once done' : 'a millisecond before the wait passed'} started a check`;
			return null;
		};
		await settle();
		const start = await check(first);
		if (start !== null) return `as it starts: ${start}`;
		for (let i = 1; i < walk_states.length; i++) {
			const s = walk_states[i - 1]!;
			const t = walk_states[i]!;
			const at = `step ${i} (${describe_step(s as unknown as State, t as unknown as State)})`;
			const { kind, p } = step_of(s, t);
			switch (kind) {
				case 'request': {
					const got = deploy_thaw_check(fed);
					run = got;
					run_settled = false;
					got.then(
						() => {
							if (run === got) run_settled = true;
						},
						() => {
							if (run === got) run_settled = true;
						}
					);
					break;
				}
				case 'wait':
					now = retry_at;
					break;
				case 'newer':
					await meta_put(MARKER_KEY, marker_of(BUILDS.newer!), { ttl: 3600 });
					break;
				case 'lost':
					await meta_delete(MARKER_KEY);
					break;
				case 'store_answers':
				case 'store_fails': {
					const a = ask_out as Ask | null;
					if (a === null) return `${at}: no store call is out in the code`;
					if (kind === 'store_fails') store_failed++;
					mode = kind === 'store_answers' ? 'answers' : fails_how(s, t);
					a.run();
					break;
				}
				case 'took':
				case 'missed': {
					const out = puts.find((x) => x.peer === p && !x.ended);
					if (out === undefined) return `${at}: no send to ${p} is out in the code`;
					out.done(kind === 'took');
					break;
				}
				default:
			}
			if (t.stage === 'asking' && s.stage !== 'asking') store_asked++;
			for (const q of Object.keys(t.sends))
				if (t.sends[q] === 'out' && s.sends[q] !== 'out') sent[q]!++;
			await settle();
			mode = 'answers';
			if (t.phase === 'unchecked' && s.phase === 'checking') retry_at = now + WAIT_MS;
			if (pending(t)) continue;
			const d = await check(t);
			if (d !== null) return `${at}: ${d}`;
			if (t.phase === 'unchecked' && t.due) continue;
			const idle = await idle_request(t);
			if (idle !== null) return `${at}: ${idle}`;
			const again = await check(t);
			if (again !== null) return `${at}, then a request that changes nothing: ${again}`;
		}
		return null;
	} catch (e) {
		return `a step threw: ${e instanceof Error ? e.stack : String(e)}`;
	} finally {
		leave();
		internals.close();
		put.mockRestore();
		warn.mockRestore();
		error.mockRestore();
		clocks.mono = mono;
	}
}

/** Walks every one of `plan`'s walks; what differed, each with its walk. */
export function walks(
	drawn: { readonly states: readonly object[]; readonly walks: readonly (readonly number[])[] },
	stop_at_first: boolean
): Promise<string[]> {
	const plan = drawn as unknown as Plan;
	const states = plan.states as unknown as S[];
	return walk_all(NAME, plan, (path) => walk(states, path), describe_step, stop_at_first);
}
