/**
 * `pnpm sim`: runs seeds against a built app and reports what broke.
 *
 *   pnpm sim                         # 20 seeds from 1, 12 actions each, palaestra
 *   pnpm sim --seed 7                # one seed (replays it exactly)
 *   pnpm sim --seed 7 --step 4       # ...stopping after action 4, its trace printed
 *   pnpm sim --runs 200 --steps 30   # more
 *   pnpm sim --from 41 --runs 200    # seeds 41 to 240
 *   pnpm sim:long                    # the nightly size
 *   --app <dir>                      # another app (its .svelte-kit/output, built with OGYGIA_RULES=1)
 *   --no-replay                      # skip the replay check (each seed run twice, traces compared)
 *   --jobs N                         # worlds at once, each in its own process (default: cores - 1)
 *
 * Seeds run in a pool of worker processes (each world has its own host, and a worker is replaced
 * once its heap is half full: a loaded server graph is never freed; a seed whose worker dies after
 * other runs runs again in a fresh one). A seed's replay runs in another worker than its first run
 * where the pool has two, so state a process keeps between worlds shows as a replay difference too.
 *
 * Each run: a world from the seed (faults: a random subset, the swarm), one visitor, a workload of
 * actions; after each action the page's errors and ogygia's rules; at the end, with every tab back
 * online, MPA equivalence for each tab whose last load was online, and cache isolation.
 *
 * THE REPLAY CHECK: every seed runs twice, and the two traces (every loop task, every action, each
 * tab's URL and DOM hash after it, what broke) must be equal byte for byte. A difference is a
 * nondeterminism leak in the simulator (real async work that moved relative to virtual time), and
 * no finding from that seed is trusted until it is fixed.
 */
import { fork, type ChildProcess } from 'node:child_process';
import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	writeFileSync,
	writeSync
} from 'node:fs';
import { availableParallelism } from 'node:os';
// (the host's real timers: a run replaces the global ones with its simulated ones)
import {
	clearInterval as clearRealInterval,
	setInterval as real_interval,
	setTimeout as real_timeout
} from 'node:timers';
import { basename, join, relative, resolve } from 'node:path';
import { getHeapStatistics } from 'node:v8';
import {
	died_line,
	idle_death,
	OUT_OF_HEAP,
	memory_death,
	memory_finding,
	Watchdog,
	worker_death,
	worker_full,
	type Heap
} from './watchdog.ts';
import { backoffAfter, type RunOf } from '@ogygia/machine';
import { region_rate_limited } from '../../../packages/core/src/policies.ts';
import { fileURLToPath } from 'node:url';
import { describe, act, next_action, ACTION_KINDS, type Action, type Mix } from './workload.ts';
import { html_kept, html_sent } from './html.ts';
import { asked_twice_each, said_waste, waste } from './waste.ts';
import {
	markup_changed,
	faulted,
	outage_only,
	hydrates_as_sent,
	Leaks,
	mpa_equivalent,
	owes_look,
	as_it_stands,
	no_cross_visitor_cache,
	no_foreign_html,
	normalize,
	opaque_untouched,
	page_errors,
	peer_answers,
	page_rules,
	text_restored,
	rewrite_rendered,
	regions_show,
	fallback_stands,
	islands_wake,
	live_events,
	server_rules,
	peer_fails_over,
	styled_regions,
	stuck,
	no_viewport_wait,
	parsed_first,
	uncaught,
	type Broken
} from './oracles.ts';
import { rng, type Rng } from './rng.ts';
import { signature } from './ci.ts';
import { ddmin, regression_test, slug } from './shrink.ts';
import type { FaultClass } from './network.ts';
import type { Tab, Visitor } from './browser.ts';
import { ORIGIN, World, type Rollover, type WorldOptions } from './world.ts';
import { builds_of, SIM_SECRET } from './builds.ts';
import { key_pair } from './keys.ts';
import { MOUNT, type GenPeer } from './gen.ts';
import type { Build } from './server.ts';
import { observe } from './observe.ts';
import { NOT_CALM, type Observed, type Seen } from '@ogygia/tooling/e2e/sim-observe.ts';
import {
	all_steps,
	Coverage,
	new_moves,
	step_of_move,
	universe,
	type RunCoverage
} from './coverage.ts';

const arg = (flag: string): string | undefined => {
	const at = process.argv.indexOf(flag);
	return at === -1 ? undefined : process.argv[at + 1];
};
const LONG = process.argv.includes('--long');
const REPLAY = !process.argv.includes('--no-replay');
/** `--calm`: the differential's world (src/differ.ts), one a real browser can play alike: no fault,
 *  no buggify point, one server with a stable secret, one build, and none of `NOT_CALM`'s actions. */
const CALM = process.argv.includes('--calm');
/** `--crowd`: the workload may draw a crowd of other visitors (workload.ts `crowd`): server-side
 *  chaos, their requests among the visitor's. Off, every seed draws as it did before crowds. */
const CROWD = process.argv.includes('--crowd') && !CALM;
/** `--collect`: a seeded host collection schedule (`WorldOptions.collect`), drawn from its own
 *  stream. Off, every seed keeps the never-collect trace it had. */
const COLLECT = process.argv.includes('--collect') && !CALM;
/** `--observe <dir>`: each run's plan and what the visitor saw after each action
 *  (@ogygia/tooling/e2e/sim-observe.ts) go to `<dir>/<app>-<seed>.sim.json`, for the differential. */
const OBSERVE = arg('--observe');
/** Buggify points on (`--no-buggify`: off), in a rules build. */
const BUGGIFY = !process.argv.includes('--no-buggify') && !CALM;
/** `--buggify-aim <a,b>`: only these points, on in every run, each firing half its calls. */
const BUGGIFY_AIM = arg('--buggify-aim')?.split(',').filter(Boolean);
// (`SIM_APP`: a found test's app, set before it imports this module)
const APP = resolve(
	arg('--app') ??
		process.env.SIM_APP ??
		fileURLToPath(new URL('../../../apps/palaestra', import.meta.url))
);
const OUTPUT = join(APP, '.svelte-kit', 'output');
/** The builds a run starts on and deploys between: the app's two sim builds (`pnpm sim:builds`),
 *  else its one build, which never deploys. */
const BUILDS: readonly Build[] =
	builds_of(APP).length > 0 && !process.argv.includes('--calm')
		? builds_of(APP)
		: // (a calm run's is the app's own build, the one its real-browser player serves)
			[{ id: 'v1', output: OUTPUT }];
/**
 * FEDERATION: `--name shell --peers cms=<app dir>,dash=<app dir>` runs the app with peer apps, each
 * at `https://<name>.test` (`WorldOptions.peers`). Every app gets the environment federation's
 * examples read: its own `<NAME>_SIGNING_KEY`, every app's `<NAME>_PUBLIC_KEY` and `<NAME>_ORIGIN`,
 * and `ORIGIN`; the keys drawn from the seed (`keys.ts`).
 */
const NAME = arg('--name') ?? 'app';
/** A generated app's plan (`src/lib/gen/plan.json`), or null for an app nobody generated: its seed
 *  (a plan file names it, so a run is played on the app it was found on), and a seed that drew a
 *  peer names it there, so its runs need no flags (`<app>-peer`, its pages mounted under `MOUNT`). */
const GEN = ((): { seed: number; peer: GenPeer | null } | null => {
	const at = join(APP, 'src', 'lib', 'gen', 'plan.json');
	if (!existsSync(at)) return null;
	const p = JSON.parse(readFileSync(at, 'utf8')) as { seed: number; peer?: GenPeer | null };
	return { seed: p.seed, peer: p.peer ?? null };
})();
const GEN_PEER = GEN?.peer ?? null;
const PEERS = (arg('--peers') ?? (GEN_PEER ? `peer=${APP}-peer` : ''))
	.split(',')
	.filter(Boolean)
	.map((p) => {
		const [name, dir] = p.split('=');
		return {
			name,
			origin: `https://${name}.test`,
			output: join(resolve(dir), '.svelte-kit', 'output')
		};
	});

/** The run's federation: the app's environment, and its peers with theirs. */
function federation(seed: number): { env: Record<string, string>; peers: WorldOptions['peers'] } {
	if (PEERS.length === 0) return { env: {}, peers: [] };
	const r = rng(seed).fork('keys');
	const apps = [{ name: NAME, origin: ORIGIN }, ...PEERS].map((a) => ({ ...a, keys: key_pair(r) }));
	const common: Record<string, string> = {};
	for (const a of apps) {
		common[`${a.name.toUpperCase()}_PUBLIC_KEY`] = a.keys.pub;
		common[`${a.name.toUpperCase()}_ORIGIN`] = a.origin;
	}
	const env_of = (a: (typeof apps)[number]) => ({
		...common,
		ORIGIN: a.origin,
		[`${a.name.toUpperCase()}_SIGNING_KEY`]: a.keys.priv
	});
	const second = GEN_PEER?.origins === 2 ? `https://${PEERS[0].name}2.test` : null;
	if (second) common[`${PEERS[0].name.toUpperCase()}2_ORIGIN`] = second;
	const peers: Array<NonNullable<WorldOptions['peers']>[number]> = apps.slice(1).map((a, i) => ({
		origin: a.origin,
		build: { id: a.name, output: PEERS[i].output, env: env_of(a) },
		...(i === 0 && second ? { replica: second } : {})
	}));
	if (second)
		peers.push({
			origin: second,
			build: {
				...peers[0].build,
				id: `${peers[0].build.id}2`,
				env: { ...env_of(apps[1]), ORIGIN: second }
			}
		});
	return { env: env_of(apps[0]), peers };
}
/** `--plan <file>`: one run of a seed with its workload spelled out (a search's or a shrink's run,
 *  as it wrote it: `{ seed, steps, plan }`). */
const PLANNED = ((): { seed: number; steps: number; plan: Plan } | null => {
	const at = arg('--plan');
	return at === undefined ? null : JSON.parse(readFileSync(at, 'utf8'));
})();
const FIRST = PLANNED?.seed ?? Number(arg('--seed') ?? arg('--from') ?? 1);
const RUNS =
	arg('--seed') !== undefined || PLANNED ? 1 : Number(arg('--runs') ?? (LONG ? 500 : 20));
const STEPS = PLANNED?.steps ?? Number(arg('--steps') ?? (LONG ? 40 : 12));
const STOP_AT = arg('--step') === undefined ? Infinity : Number(arg('--step'));

/** Real elapsed ms (the run replaces `performance.now` and `Date` with virtual time). */
const wall = (): number => Number(process.hrtime.bigint() / 1000n) / 1000;

/** The app's pages without parameters, from its route tree (groups `(x)` are not in the URL). */
function route_paths(app: string): string[] {
	const out: string[] = [];
	const walk = (dir: string, url: string): void => {
		for (const e of readdirSync(dir, { withFileTypes: true })) {
			if (e.isFile() && e.name === '+page.svelte') out.push(url || '/');
			if (!e.isDirectory() || e.name.includes('[')) continue;
			walk(join(dir, e.name), /^\(.*\)$/.test(e.name) ? url : `${url}/${e.name}`);
		}
	};
	walk(join(app, 'src', 'routes'), '');
	return out.sort();
}
/** Pages of the test app whose island fails on purpose, for an e2e that checks how the failure is
 *  said: walking them, islands-wake would have to excuse a failure. Never add one to hide a real
 *  failure. */
const NOT_WALKED: ReadonlyArray<{ path: string; why: string }> = [
	{
		path: '/ctx-store-method/read',
		why: 'its island reads a context store left behind on the server, so it throws store_method_cannot_cross as it hydrates (apps/palaestra/e2e/ctx-store-method.spec.ts)'
	}
];
/** The paths the visitor goes to: the app's route tree, and `--paths /a,/b` (a programmatic
 *  router's, a mounted peer's pages, which no route file names). */
export const PATHS: readonly string[] = [
	...route_paths(APP).filter((p) => !NOT_WALKED.some((n) => n.path === p)),
	...(arg('--paths') ?? '').split(',').filter((p) => p.startsWith('/')),
	...(GEN_PEER?.pages ?? []).map((p) => MOUNT + p.path)
];
/** Paths an app's e2e serves itself (`page.route`), not its build: palaestra's /wake-gate holds a
 *  slow script its spec releases (e2e/wake-gate.spec.ts). */
const SUPPLIED = ['/wake-gate-slow.js'];
const FAULTS: FaultClass[] = ['delay', 'reorder', 'drop', 'duplicate', 'cut', 'tamper', 'redirect'];

/** FNV-1a, hex: a DOM's fingerprint in the trace. */

function fingerprint(s: string): string {
	let h = 0x811c9dc5;
	for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
	return (h >>> 0).toString(16).padStart(8, '0');
}

export interface RunResult {
	readonly seed: number;
	readonly faults: FaultClass[];
	readonly actions: Action[];
	readonly broken: Broken[];
	readonly steps: number;
	readonly ms: number;
	/** The full trace: loop tasks, actions, each tab's URL and DOM fingerprint, findings. */
	readonly log: string[];
	/** The buggify points that fired, `point×times`. */
	readonly buggified: string[];
	/** The machine steps the run's pages took and the buggify points it was asked about. */
	readonly coverage: RunCoverage;
	/** What the network did to the tabs' own requests to the app: the real-browser tier does it
	 *  again (apps/palaestra/e2e/sim-replay.spec.ts). */
	readonly wire: readonly WireFault[];
	/** Whether its engine had idle callbacks (a plan of it replays on the same engine). */
	readonly idle: boolean;
	/** What the visitor saw after each action (`--observe`), else empty. */
	readonly seen: readonly Seen[];
	/** Each thing a planned action named that its page no longer had, `action <n>: ...`: a plan
	 *  that misses its step says why (src/sweep.ts). */
	readonly missed: readonly string[];
}

/** A request of tab `tab` (0 is the first) the network dropped or cut: the `nth` (from 0) of the
 *  tab's requests for `method path` (path and query). */
export interface WireFault {
	readonly tab: number;
	readonly method: string;
	readonly path: string;
	readonly nth: number;
	readonly kind: 'drop' | 'cut';
}

/** The run's {@link WireFault}s, from its exchanges in the order they were asked. */
function wire_faults(world: World): WireFault[] {
	const counts = new Map<string, number>();
	const out: WireFault[] = [];
	for (const e of world.network.exchanges) {
		const tab = /^tab-(\d+)#/.exec(e.from);
		const u = new URL(e.url);
		if (tab === null || u.origin !== ORIGIN) continue;
		const at = { tab: Number(tab[1]) - 1, method: e.method, path: u.pathname + u.search };
		const key = `${at.tab} ${at.method} ${at.path}`;
		const nth = counts.get(key) ?? 0;
		counts.set(key, nth + 1);
		const kind = e.status === 'dropped' ? 'drop' : e.cut ? 'cut' : null;
		if (kind !== null) out.push({ ...at, nth, kind });
	}
	return out;
}

/**
 * A run's workload spelled out, in place of the seed's own: these actions first, then (with a
 * `tail`) actions drawn from the stream `workload <tail>`, weighed by `mix`, up to the run's steps.
 * The world (faults, servers, deploys, buggify) is still the seed's. A search mutates a run this
 * way (its first actions, then a new tail), and a shrink drops actions from it.
 */
export interface Plan {
	readonly actions: readonly Action[];
	readonly tail?: string;
	readonly mix?: Mix;
	/** Whether its engine has idle callbacks; absent, it does (a plan written before the simulator
	 *  had engines without them, a sweep plan's too, replays as it was found). */
	readonly idle?: boolean;
}

/** The longest a 429 can park what document `t` owes: its `Retry-After`, at most
 *  `region_rate_limited`'s backoff, plus the half again at random the holes waiting with it add
 *  (runtime/hole-retries.ts). */
const TOLD_TO_WAIT_MS = backoffAfter(region_rate_limited, region_rate_limited.attempts, 0) * 1.5;

/** Whether a server answered document `t` with a 429 that may still be asking it to wait: what the
 *  page owes comes once that wait is over. An older 429 is no excuse. */
function told_to_wait(world: World, t: Tab): boolean {
	const since = world.loop.now - TOLD_TO_WAIT_MS;
	return world.network.exchanges.some(
		(e) => e.from === t.realm && e.status === 429 && e.at >= since
	);
}

/** `a`, on a tab the world has (a shrunk plan may have dropped the action that opened its tab). */
function on_a_tab(a: Action, tabs: number): Action {
	return 'tab' in a && a.tab >= tabs ? { ...a, tab: a.tab % Math.max(1, tabs) } : a;
}

/**
 * Rests, and runs time on while one of `tabs` has a timer set, a minute at most, resting again
 * after each step: a wait on a run's way out is not a hang. A backoff of seconds is a page's
 * one-shot timer, due later than rest's 2 s, and its try goes on the wire and may set the next (the
 * rollover's 1, 3 and 9 s; test/found/deploy-recovery-waits.test.ts).
 */
async function wait_timers(world: World, tabs: () => Tab[]): Promise<void> {
	const until = Math.min(world.loop.now + 60_000, world.loop.horizon);
	for (;;) {
		await world.rest();
		if (
			!(
				world.loop.now < until &&
				world.loop.next_at <= until &&
				tabs().some((t) => t.platform?.pending().includes('timeout'))
			)
		)
			return;
		await world.loop.step();
	}
}

/**
 * THE RUN'S END RESTS, before any end-of-run oracle judges a tab: `v`'s tabs back on the network,
 * then {@link wait_timers} on every judged tab (`v`'s and the crowd's, none a release served), with
 * no look. Every end-of-run oracle judges every tab at the moment this leaves; a tab owed a look
 * then ({@link owes_look}) as it stands, what it waits for set aside, as between actions
 * (test/hidden-tab.node.test.ts › at main's moment). Those tabs, for {@link look_at_end}.
 */
export async function rest_at_end(world: World, v: Visitor): Promise<Tab[]> {
	const judged = (): Tab[] =>
		[v, ...world.crowd].flatMap((who) => who.tabs).filter((t) => !world.on_release(t.realm));
	for (const t of v.tabs) world.network.offline(t.name, false);
	await wait_timers(world, judged);
	return judged().filter(owes_look);
}

/**
 * THE VISITOR LOOKS, once the run's end judged every tab at its rest ({@link rest_at_end}): each
 * visitor, the crowd's too, looks at each of their tabs in `owed` once. The tab is shown, and
 * stays shown through {@link wait_timers} on it alone, its own minute from the look: what waited
 * for a frame (a `visible` island its hole brought after it went behind, one whose first frame
 * came after it went behind) has it, and a backoff what woke then set is waited out in front,
 * where its retry wakes too (test/hidden-tab.node.test.ts, #2176, #2091; palaestra seed 13,
 * test/found/behind-before-first-frame.test.ts). Then the tab that was in front is put back. Only
 * those tabs are judged again, so time this takes hides nothing in any other; one that owes a new
 * look after it is not looked at again (while a frame waits, its wakes are set aside)
 * (test/hidden-tab.node.test.ts › looks at a tab once). Judged again, by `run()`: what each set
 * aside as it stood, its islands' wakes (test/run-end-behind.node.test.ts › is judged again once
 * looked at), and the visitor's against a shown fresh load, one with a `known` finding as it stood
 * too, unless the look's own requests met a fault (palaestra seed 13). One judged as it stood
 * showed a difference only if its observers never had a frame, and that is the finding: it is not
 * judged against a fresh load again (test/run-end-behind.node.test.ts › judged as it stood before
 * the run end looks).
 */
export async function look_at_end(world: World, v: Visitor, owed: readonly Tab[]): Promise<void> {
	for (const who of [v, ...world.crowd]) {
		const front = who.tabs.find((t) => !t.hidden);
		const looked = who.tabs.filter((t) => owed.includes(t));
		for (const t of looked) {
			world.browsers.focus(who, t);
			await wait_timers(world, () => [t]);
		}
		if (looked.length === 0 || front === undefined) continue;
		world.browsers.focus(who, front);
		await world.rest();
	}
}

/** One seeded run. */
export async function run(
	seed: number,
	steps = STEPS,
	stop_at = Infinity,
	/** Called once the world is at rest, before the end checks (a found bug's test looks here). */
	at_rest?: (world: World, visitor: Visitor) => Promise<void>,
	/** The workload, spelled out (default: the seed's). */
	plan?: Plan
): Promise<RunResult> {
	const r = rng(seed).fork('swarm');
	// swarm testing: each run turns on its own subset of fault classes
	const faults = FAULTS.filter(() => r.chance(0.4));
	// (stalls on a stream of their own: the swarm's other draws stay as they were)
	if (rng(seed).fork('swarm stall').chance(0.3)) faults.push('stall');
	// (a peer replica down, on its own stream too; only a peer at two origins has one)
	if (GEN_PEER?.origins === 2 && rng(seed).fork('swarm down').chance(0.4)) faults.push('down');
	// (a calm run draws the same, then drops it: its other draws stay the seed's)
	if (CALM) faults.length = 0;
	// and its own servers: sometimes two instances behind the front door (each request to the
	// seed's pick), their clocks up to 5 s apart
	const instances = r.chance(0.3) && !CALM ? 2 : 1;
	const skew = instances > 1 && r.chance(0.5) ? 5_000 : 0;
	// and how a deploy goes out: at once or rolling (old and new servers side by side for 10 s),
	// the old build's content-hashed files kept or gone, the CDN purged or not
	const rollover: Rollover = {
		window: r.chance(0.5) ? 10_000 : 0,
		old_files: r.chance(0.5),
		purge: r.chance(0.5)
	};
	// and whether the app set a stable secret (most do; without one, a deploy refuses old holes)
	const secret = r.chance(0.7) || CALM ? SIM_SECRET : undefined;
	const fed = federation(seed);
	const world = await World.make({
		seed,
		builds: BUILDS.map((b) => ({ ...b, env: { ...b.env, ...fed.env } })),
		peers: fed.peers,
		rollover,
		secret,
		faults: new Set(faults),
		// (an action takes up to its 30 s budget, and a run ends at rest after it: room for all)
		horizon: (steps + 2) * 60_000,
		supplied: SUPPLIED,
		instances,
		skew,
		buggify: !BUGGIFY
			? undefined
			: BUGGIFY_AIM
				? { on: 1, fires: 0.5, aim: BUGGIFY_AIM }
				: { on: 0.3, fires: 0.2 },
		// (a plan replays on its own engine; a seed's own workload draws one)
		...(plan ? { idle: plan.idle ?? true } : {}),
		...(COLLECT ? { collect: { rate: 0.02 } } : {})
	});
	running = world;
	world.loop.note(
		`servers: ${instances}, clocks up to ${skew} ms apart, ${secret ? 'a stable secret' : 'no secret'}`
	);
	const actions: Action[] = [];
	const missed: string[] = [];
	const broken: Broken[] = [];
	/** The document each tab had when it was last pressed in (by tab name). */
	const pressed = new Map<string, number>();
	/** Each document's exchange count when a press or a deploy first came (by realm). */
	const disturbed = new Map<string, number>();
	const leaks = new Leaks();
	const log = world.loop;
	/** Machine steps the pages took, with how often. */
	const steps_taken: Record<string, number> = {};
	/** What the visitor saw after each action (`--observe`). */
	const seen: Seen[] = [];
	try {
		const v = world.visitor('visitor');
		/** Every tab the run judges: the visitor's, and a crowd's (workload.ts `crowd`). */
		const tabs = (): Tab[] => [...v.tabs, ...world.crowd.flatMap((c) => c.tabs)];
		const judged = (): Tab[] => tabs().filter((t) => !world.on_release(t.realm));
		const owes_no_waste = (t: Tab): boolean =>
			v.tabs.includes(t) &&
			!world.on_release(t.realm) &&
			pressed.get(t.name) !== t.documents &&
			!faulted(world, t) &&
			!world.skewed_for(t.realm);
		const unheard = (): void => {
			for (const t of tabs().filter((t) => world.on_release(t.realm))) {
				t.errors.length = 0;
				t.console.length = 0;
				t.said_by.clear();
			}
		};
		// (the network's exchanges since the last check: a fault among them explains what was said)
		let since = 0;
		/** Each document's machine moves read so far (by realm): its log keeps only its last lines,
		 *  so it is read after every action. */
		const moves_read = new Map<string, number>();
		const hear_moves = (): void => {
			// (every document's, a left one's too: one replaced inside an action took steps too)
			const logs: Array<[string, string]> = judged().flatMap((t) =>
				[...t.moves_by].map(([realm, read]): [string, string] => [realm, read()])
			);
			// (and each server's, the app's and its peers')
			for (const s of [...[...world.servers.values()].flat(), ...world.peers.values()])
				logs.push([`server ${s.build.id} ${s.name}`, s.moves()]);
			for (const [realm, text] of logs) {
				const { lines, total } = new_moves(text, moves_read.get(realm) ?? 0);
				moves_read.set(realm, total);
				for (const line of lines) {
					const s = step_of_move(line);
					if (s !== null) steps_taken[s] = (steps_taken[s] ?? 0) + 1;
				}
			}
		};
		/** Each tab looked at, after `what`: its DOM and what it holds in the trace, and the oracles. */
		const look = (what: string): void => {
			hear_moves();
			unheard();
			if (OBSERVE !== undefined)
				seen.push(
					observe(
						world,
						v,
						seen.length === 0 ? 'first load' : `${seen.length} ${actions.at(-1)?.kind}`,
						since
					)
				);
			for (const t of judged()) {
				const doc = t.page.mainFrame.document as unknown as Document;
				log.note(`${t.name} ${t.page.mainFrame.url} dom ${fingerprint(normalize(doc))}`);
				for (const line of [...t.errors, ...t.console])
					log.note(`${t.name} said ${line.split('\n')[0]}`);
				const h = t.held();
				log.note(
					`${t.name} holds ${h.listeners} listeners ${h.intervals} intervals ${h.observers} observers`
				);
				for (const b of [
					page_errors(t, world, since),
					hydrates_as_sent(t, world),
					no_foreign_html(t),
					opaque_untouched(t),
					page_rules(t, world),
					leaks.check(t, world, pressed.get(t.name) === t.documents),
					live_events(t, world),
					GEN_PEER ? peer_answers(t, world, since, GEN_PEER.mount) : null,
					t.hidden ? islands_wake(t, world) : null,
					owes_no_waste(t) ? said_waste(t) : null
				])
					// (a known one once: it is told again after every action while the bug stands)
					if (b && !(b.oracle === 'known' && broken.some((k) => k.detail.endsWith(b.detail))))
						broken.push({ ...b, detail: `after ${what}: ${b.detail}` });
				t.errors.length = 0;
				t.console.length = 0;
				t.said_by.clear();
			}
			const hops_from = since;
			since = world.network.exchanges.length;
			for (const u of [uncaught(world), server_rules(world), peer_fails_over(world, hops_from)])
				if (u && !(u.oracle === 'known' && broken.some((k) => k.detail.endsWith(u.detail))))
					broken.push({ ...u, detail: `after ${what}: ${u.detail}` });
		};
		/**
		 * AT REST, every tab (a faulted one too: a failure must end a wait as surely as an answer):
		 * no machine left mid-work, and ogygia's rules hold (a crowd's tabs too). Judged at every rest
		 * an action leaves, not only the run's last: a page left before the end was never judged
		 * (test/rest-every-action.node.test.ts).
		 */
		const owed_at_rest = (t: Tab): Array<Broken | null> => [
			stuck(t),
			// (and one nobody has looked at never held its islands for a viewport)
			no_viewport_wait(t),
			// (and no document's island load gate opened before it was parsed)
			parsed_first(t),
			page_rules(t, world),
			// (and a reshaped page's trimmed text came back with its whitespace)
			text_restored(t, world),
			// (and its rewrite rendered every element it matched, the outermost only)
			rewrite_rendered(t, world),
			// (and every region shows something, unless a press made the page the visitor's own)
			pressed.get(t.name) === t.documents ? null : regions_show(t, world),
			// (and no hole that wakes on its own still shows its fallback, pressed or not: a press
			// changes what a region shows, never whether a hole is owed its answer)
			fallback_stands(t, world),
			// (and no island that wakes on its own still sleeps: its twin for islands)
			islands_wake(t, world),
			// (and every live region was heard announcing the tick it shows, pressed or not: a press
			// changes a button's own count, which the oracle leaves out, never a tick)
			live_events(t, world),
			// (and every region on screen keeps its styles, pressed or not: a soft refresh is a
			// press, and it must not take a sheet out from under a region it keeps)
			styled_regions(t, world)
		];
		/** Whether an action left the world at rest, and `t`'s document as the run's end judges it:
		 *  on the network, untouched by any fault or a deploy's missing files (the rollover's
		 *  backoff: test/found/deploy-recovery-waits.test.ts), and never told by a server to wait (a
		 *  429: the islands endpoint's rate limit asks up to a minute, policies.ts
		 *  `region_rate_limited`; test/found/rate-limited-holes-wait.test.ts), so nothing it owes
		 *  waits on a retry's timer (a backoff the end waits out; most pages keep some timer set, so
		 *  the end's own rule, none set, would judge almost no action). */
		const resting = (t: Tab): boolean =>
			world.at_rest() &&
			world.network.online(t.name) &&
			!faulted(world, t) &&
			!told_to_wait(world, t) &&
			!world.skewed_for(t.realm);
		const first = world.tab(v);
		await world.go(first, 'goto', '/');
		// (the first document is looked at before the visitor acts: what it said is its own, judged
		// by its own faults, not the next document's; generated-app seed 88, a cut runtime whose
		// changed onerror text no longer read as ogygia's code)
		look('the first load');
		const wr = world.rng.fork(plan?.tail === undefined ? 'workload' : `workload ${plan.tail}`);
		const given = plan?.actions ?? [];
		const total = plan === undefined || plan.tail !== undefined ? steps : given.length;
		for (let i = 0; i < total && i < stop_at && !broken.some((b) => b.oracle !== 'known'); i++) {
			const a =
				i < given.length
					? on_a_tab(given[i], v.tabs.length)
					: next_action(
							wr,
							v.tabs.length,
							PATHS,
							world.deployed.length < BUILDS.length - 1,
							plan?.mix,
							CROWD
						);
			// (a calm run leaves out what a real browser cannot play alike: the player does too)
			if (CALM && NOT_CALM.includes(a.kind)) continue;
			actions.push(a);
			log.note(`action ${i + 1}: ${describe(a)}`);
			// (what a press or a deploy does is on purpose: each document's asks are judged up to it;
			// a press's mark waits to hear it clicked, #1038)
			const before = new Map(v.tabs.map((t) => [t.realm, world.network.exchanges.length]));
			if (a.kind === 'deploy')
				for (const t of v.tabs)
					if (!disturbed.has(t.realm)) disturbed.set(t.realm, world.network.exchanges.length);
			// (an eager press comes once the next document is in: the marks are that document's)
			const picks = await act(
				world,
				v,
				a,
				ORIGIN,
				() => {
					for (const t of v.tabs) {
						if (!disturbed.has(t.realm)) disturbed.set(t.realm, world.network.exchanges.length);
						pressed.set(t.name, t.documents);
					}
				},
				// (the pointer woke a region waiting for the visitor: that document is theirs, as a
				// press's is; gen 56, seed 74, test/hover-own.node.test.ts)
				(t) => {
					if (!disturbed.has(t.realm)) disturbed.set(t.realm, world.network.exchanges.length);
					pressed.set(t.name, t.documents);
				}
			);
			// (what it picked, by name: its plan picks the same on a page whose elements moved)
			if (picks.names.length > 0) actions[actions.length - 1] = { ...a, names: picks.names };
			for (const m of picks.missed) missed.push(`action ${i + 1} (${describe(a)}): ${m}`);
			// (a press changes an island's state: the document shows the visitor's own state from then
			// on, kept across client navigations, which no fresh load has; its next document is clean.
			// And it may change the server's (a cart, a counter a command bumps), which every other
			// tab's document predates: seed 221, /cart-b in another tab)
			// (only a press that clicked: one that found no button left every document the server's, #1038)
			if (picks.pressed)
				for (const t of v.tabs) {
					pressed.set(t.name, t.documents);
					const at = before.get(t.realm);
					if (at !== undefined && !disturbed.has(t.realm)) disturbed.set(t.realm, at);
				}
			look(describe(a));
			for (const t of judged().filter(resting)) {
				log.note(`${t.name} at rest after ${describe(a)}`);
				for (const b of owed_at_rest(t))
					if (b && !(b.oracle === 'known' && broken.some((k) => k.detail.endsWith(b.detail))))
						broken.push({ ...b, detail: `after ${describe(a)}: at rest: ${b.detail}` });
			}
			// (a settle that gave up let the loop go on while real work was in flight: from there the run
			// is not its seed's, so it is said, with what it waited on; #1612)
			for (const s of world.loop.stalled.splice(0))
				broken.push({
					oracle: 'settle-stalled',
					detail: `at ${s.at} ms, action ${i + 1}: real work still in flight after the settle's wait: ${s.waiting.join(', ')}`
				});
			// (past its horizon the world stops: nothing after it would be a finding about the app)
			if (world.loop.now >= world.loop.horizon)
				broken.push({
					oracle: 'horizon',
					detail: `virtual time reached the run's horizon (${world.loop.horizon} ms) at action ${i + 1}`
				});
			// (a known one, a filed bug's, does not end the run: what comes after may be new)
			if (broken.some((b) => b.oracle !== 'known')) break;
		}
		// (a `--step` past the last action prints the trace through rest)
		if (broken.every((b) => b.oracle === 'known') && stop_at > total) {
			const owed = await rest_at_end(world, v);
			log.note(
				`run end judged at ${world.loop.now} ms, ${owed.map((t) => t.name).join(' ') || 'no tab'} owed a look`
			);
			hear_moves();
			await at_rest?.(world, v);
			for (const t of judged())
				for (const b of owed_at_rest(t))
					if (b) broken.push({ ...b, detail: `at rest: ${b.detail}` });
			// (a document a deploy failed a download of is degraded as a faulted one is: by the host.
			// One only an outage touched is back on the network, and owes what a fresh load shows:
			// THE OUTAGE OVER, the page recovers)
			const compared = (t: Tab): boolean =>
				pressed.get(t.name) !== t.documents &&
				!(faulted(world, t) && !outage_only(world, t)) &&
				!world.skewed_for(t.realm);
			const recovers = (t: Tab, b: Broken): Broken =>
				outage_only(world, t) && b.oracle !== 'known' ? { ...b, oracle: 'outage-recovery' } : b;
			/** The visitor's tabs owed a look, each with a `known` finding it showed as it stood: each is
			 *  judged against a shown fresh load once looked at. */
			const looked_at = new Map<Tab, Broken | undefined>();
			for (const t of v.tabs.filter((t) => !world.on_release(t.realm) && compared(t))) {
				// (NO WASTE: a document the network or an outage touched asks again on purpose)
				const w = owes_no_waste(t) ? waste(world, t) : null;
				if (w) broken.push(w);
				if (owed.includes(t)) {
					log.note(`${t.name} ${t.page.mainFrame.url} judged as it stands`);
					const stood = await as_it_stands(world, v, t);
					if (stood && stood.oracle !== 'known') broken.push(recovers(t, stood));
					else looked_at.set(t, stood ?? undefined);
					continue;
				}
				log.note(`${t.name} ${t.page.mainFrame.url} judged against a fresh load`);
				const b = await mpa_equivalent(world, v, t);
				if (b) broken.push(recovers(t, b));
			}
			// (NO WASTE in any document of the run, a left one's too, each up to what disturbed it)
			const asked = asked_twice_each(
				world,
				new Map(
					v.tabs.flatMap((t) => [...t.swaps_by]).filter(([realm]) => !world.on_release(realm))
				),
				disturbed
			);
			if (asked) broken.push(asked);
			const c = no_cross_visitor_cache(world);
			if (c) broken.push(c);
			// GOOD HTML: what the servers sent, and what each tab's document is at rest (one whose markup
			// the network changed set aside, a region answer's too)
			const sent = await html_sent(world);
			if (sent) broken.push(sent);
			for (const t of judged()) {
				if (markup_changed(world, t)) continue;
				const kept = html_kept(t);
				if (kept) broken.push({ ...kept, detail: `${t.page.mainFrame.url}: ${kept.detail}` });
			}
			await look_at_end(world, v, owed);
			hear_moves();
			for (const t of owed) {
				const b = islands_wake(t, world);
				if (b) broken.push({ ...b, detail: `looked at: ${b.detail}` });
			}
			for (const [t, stood] of looked_at) {
				if (!compared(t)) continue;
				log.note(`${t.name} ${t.page.mainFrame.url} looked at, judged against a fresh load`);
				const b = await mpa_equivalent(world, v, t, undefined, stood);
				if (b) broken.push(recovers(t, b));
			}
		}
		for (const b of broken) log.note(`broken ${b.oracle}: ${b.detail}`);
		const buggified = [...world.buggified]
			.filter(([, b]) => b.fired > 0)
			.map(([point, b]) => `${point}×${b.fired}`)
			.sort();
		return {
			seed,
			faults,
			actions,
			broken,
			steps: world.loop.ran,
			ms: 0,
			log: world.loop.log,
			buggified,
			coverage: { steps: steps_taken, points: Object.fromEntries(world.buggified) },
			wire: wire_faults(world),
			idle: world.idle,
			seen,
			missed
		};
	} finally {
		await world.end();
	}
}

/** The first line where two traces differ, with a little before it; '' when they are equal. */
export function trace_difference(a: readonly string[], b: readonly string[]): string {
	let i = 0;
	while (i < a.length && i < b.length && a[i] === b[i]) i++;
	if (i === a.length && i === b.length) return '';
	const from = Math.max(0, i - 3);
	return [
		`at line ${i + 1} of ${a.length} / ${b.length}:`,
		...a.slice(from, i + 2).map((l, k) => `${from + k === i ? '-' : ' '} ${l}`),
		'  ---',
		...b.slice(from, i + 2).map((l, k) => `${from + k === i ? '+' : ' '} ${l}`)
	].join('\n');
}

/** The repository root (the machines' source, for coverage's targets). */
const ROOT = resolve(import.meta.dirname, '..', '..', '..');

/** What runs reached, against every machine step of the packages: a line to print, and the numbers
 *  for results.json (each machine a run touched, with the steps it still misses). */
function coverage_summary(covered: Coverage) {
	const machines = universe(ROOT);
	const r = covered.report(machines);
	const unreached_recovery = covered.unreached_recovery(machines);
	const points = [...covered.points].map(([point, c]) => ({ point, ...c }));
	const fired = points.filter((p) => p.fired > 0).length;
	return {
		line: `coverage: ${r.reached}/${r.total} machine steps (${Math.round((r.reached / r.total) * 100)}%), ${r.machines_touched}/${r.per_machine.length} machines touched, ${unreached_recovery.length} recovery steps unreached; buggify: ${fired}/${points.length} points fired (${points.map((p) => `${p.point} ${p.fired}/${p.asked}`).join(', ') || 'none asked'})`,
		reached: r.reached,
		total: r.total,
		machines_touched: r.machines_touched,
		machines: r.per_machine
			.filter((m) => m.reached > 0)
			.map((m) => ({ name: m.name, reached: m.reached, total: m.total, missing: m.missing })),
		untouched: r.per_machine.filter((m) => m.reached === 0).map((m) => `${m.pkg}/${m.name}`),
		/** Every machine step reached, for the steps ledger (src/steps.ts `--sweep`). */
		steps_reached: [...all_steps(machines)].filter((s) => covered.steps.has(s)).sort(),
		unknown: r.unknown,
		/** Recovery steps (a retry, an offline wait, a failure, a give-up, a keep running out) no run
		 *  reached: each wants a buggify point, a fault or an app shape that leads there. */
		unreached_recovery,
		points
	};
}

/** A run, timed in real ms. */
async function timed(
	seed: number,
	steps: number,
	stop_at: number,
	plan?: Plan
): Promise<RunResult> {
	const t = wall();
	const res = await run(seed, steps, stop_at, undefined, plan);
	return { ...res, ms: wall() - t };
}

/** `--guided N`: a coverage-guided search of N runs (else: seeds in order). */
const GUIDED = Number(arg('--guided') ?? 0);
/** Where a search writes each failing run's plan (`--plan` replays it). */
const PLANS = join(import.meta.dirname, '..', 'plans');

/** A plan file (`--plan`, `--shrink`, and the real-browser tier's `SIM_PLANS`): the run's seed,
 *  workload and app (a generated one's seed: `gen`), what the network did to its requests, and
 *  what it found. */
function plan_json(seed: number, plan: Plan, res: RunResult): string {
	const found = res.broken.map((b) => `[${b.oracle}] ${b.detail.split('\n')[0]}`);
	const gen = GEN?.seed;
	return `${JSON.stringify({
		seed,
		steps: plan.actions.length,
		plan,
		app: APP,
		gen,
		wire: res.wire,
		found
	})}\n`;
}

/** A run the search keeps: it reached something no run before it had. */
interface Kept {
	readonly seed: number;
	readonly plan: Plan;
	/** How much it reached first (steps, fired points): a parent is picked by it. */
	readonly found: number;
}

/** A swarm over the workload: some kinds of action off for the run, some heavy. */
function swarm_mix(g: Rng): Mix {
	const mix: Partial<Record<Action['kind'], number>> = {};
	for (const kind of ACTION_KINDS)
		mix[kind] =
			kind === 'wait'
				? 1
				: g.weighted<number>([
						[0, 1],
						[1, 2],
						[3, 1]
					]);
	return mix;
}

/**
 * THE COVERAGE-GUIDED SEARCH. A run that reaches a machine step or fires a buggify point no run
 * before it had is kept, as its seed and its actions. Most next runs mutate a kept one: its world
 * (the seed's), its first actions up to a random cut, then a new tail drawn from a stream of its
 * own, half the time under a new mix of actions (a swarm over what the visitor does). The rest are
 * fresh seeds. A failure's plan is written to `internal/sim/plans/` and run again from the plan
 * alone (`--plan` replays it, and must give the same trace). The search's choices depend on which
 * run ends first, so the search itself does not replay; each run in it does.
 */
async function guided(): Promise<void> {
	mkdirSync(join(PLANS, 'kept'), { recursive: true });
	const started = wall();
	const pool = new Pool(JOBS);
	const g = rng(FIRST).fork('guided');
	const covered = new Coverage();
	const kept: Kept[] = [];
	const fresh_first = Math.min(GUIDED, Math.max(JOBS, 8));
	let next_seed = FIRST;
	let made = 0;
	let ran = 0;
	let failed = 0;
	let leaks = 0;
	const next = (): { seed: number; plan?: Plan; label: string } => {
		made++;
		if (made <= fresh_first || kept.length === 0 || g.chance(0.25)) {
			const seed = next_seed++;
			return { seed, label: `seed ${seed}` };
		}
		const parent = g.weighted<Kept>(kept.map((k) => [k, 1 + k.found]));
		const cut = g.int(parent.plan.actions.length + 1);
		const tail = `m${made}`;
		const mix = g.chance(0.5) ? swarm_mix(g) : parent.plan.mix;
		return {
			seed: parent.seed,
			plan: { actions: parent.plan.actions.slice(0, cut), tail, mix, idle: parent.plan.idle },
			label: `seed ${parent.seed} ${tail} (${cut} kept${mix ? ', mixed' : ''})`
		};
	};
	const done = async (
		c: { seed: number; plan?: Plan; label: string },
		res: RunResult,
		worker: number
	): Promise<void> => {
		ran++;
		const plan: Plan = { actions: res.actions, mix: c.plan?.mix, idle: res.idle };
		const fresh = covered.add(res.coverage);
		if (fresh.length > 0) {
			kept.push({ seed: c.seed, plan, found: fresh.length });
			// (the interesting runs, for the real-browser tier: apps/palaestra/e2e/sim-replay.spec.ts)
			writeFileSync(
				join(PLANS, 'kept', `${c.label.replace(/\W+/g, '-')}.json`),
				plan_json(c.seed, plan, res)
			);
		}
		const bad = res.broken.filter((b) => b.oracle !== 'known');
		if (fresh.length > 0 || bad.length > 0)
			console.log(
				`${bad.length ? 'FAIL' : 'new '} ${c.label}: ${res.actions.length} actions${fresh.length ? `, ${fresh.length} new: ${fresh.slice(0, 4).join('; ')}${fresh.length > 4 ? '; …' : ''}` : ''}`
			);
		if (bad.length === 0) return;
		failed++;
		const file = join(PLANS, `${c.label.replace(/[^\w]+/g, '-').replace(/-$/, '')}.json`);
		writeFileSync(file, plan_json(c.seed, plan, res));
		for (const b of bad) console.log(`  [${b.oracle}] ${b.detail.split('\n').join('\n    ')}`);
		// (its plan alone gives the same run: what `--plan` replays)
		const again = await pool.run(c.seed, res.actions.length, Infinity, worker, plan);
		const diff = trace_difference(res.log, again.result.log);
		if (diff !== '') leaks++;
		console.log(
			`  plan: ${file}${diff === '' ? ' (replays the same)' : `\n  the plan's replay DIFFERS:\n    ${diff.split('\n').join('\n    ')}`}`
		);
	};
	await new Promise<void>((all_done) => {
		let flying = 0;
		const pump = (): void => {
			while (flying < JOBS && made < GUIDED) {
				const c = next();
				flying++;
				void pool.run(c.seed, STEPS, Infinity, -1, c.plan).then(async ({ result, worker }) => {
					await done(c, result, worker);
					flying--;
					if (ran % 50 === 0) console.log(`[${ran} runs] ${coverage_summary(covered).line}`);
					if (flying === 0 && made >= GUIDED) all_done();
					else pump();
				});
			}
		};
		pump();
	});
	const verdict = end_pool(pool, failed);
	failed = verdict.failed;
	const coverage = coverage_summary(covered);
	const seconds = Math.round((wall() - started) / 100) / 10;
	writeFileSync(
		join(import.meta.dirname, '..', 'results.json'),
		`${JSON.stringify(
			{
				app: APP,
				guided: GUIDED,
				from: FIRST,
				failed,
				plan_leaks: leaks,
				seconds,
				kept: kept.length,
				coverage,
				reruns: pool.reruns,
				idle_memory_deaths: pool.idle_memory_deaths,
				retired: pool.retired,
				findings: verdict.findings
			},
			null,
			'\t'
		)}\n`
	);
	console.log(
		`\n${GUIDED} guided runs (${next_seed - FIRST} fresh seeds, ${kept.length} kept), ${failed} failed, ${leaks} plan replay leaks, ${seconds} s`
	);
	console.log(coverage.line);
	process.exitCode = failed || leaks ? 1 : 0;
}

/** `--shrink <plan file>`: a failing run's plan (a search's, or `{ seed, steps, plan }` by hand). */
const SHRINK = arg('--shrink');
/** `--known`: a shrink may take a filed bug's finding (`known`) when the run finds nothing new. */
const KNOWN_TOO = process.argv.includes('--known');

/**
 * Shrinks a failing run to the fewest actions that fail the same way (src/shrink.ts), replays the
 * shrunk run twice (its traces must be equal), prints its actions, its finding and its trace's
 * tail, and writes its plan (`plans/<name>.min.json`, for `--plan`) and its regression test
 * (`.scratch/found/<name>.test.ts`, which fails while the bug stands; filed, it moves to test/found
 * on a sim/found-* branch).
 */
async function shrink(file: string): Promise<void> {
	const given = JSON.parse(readFileSync(file, 'utf8')) as {
		seed: number;
		steps?: number;
		plan?: Plan;
	};
	const seed = given.seed;
	const pool = new Pool(JOBS);
	// (no plan: the seed's own workload, of `steps` actions, spelled out by its run)
	const plan: Plan =
		given.plan ??
		(await pool.run(seed, given.steps ?? STEPS, Infinity).then(({ result }) => ({
			actions: result.actions,
			idle: result.idle
		})));
	const ran = (actions: readonly Action[], avoid = -1) =>
		pool.run(seed, actions.length, Infinity, avoid, { actions, mix: plan.mix, idle: plan.idle });
	const first = (await ran(plan.actions)).result;
	// (a new finding first; else a filed one's, to shrink its repro)
	const bad =
		first.broken.find((b) => b.oracle !== 'known') ?? (KNOWN_TOO ? first.broken[0] : undefined);
	if (bad === undefined) {
		end_pool(pool, 0);
		console.log(
			`seed ${seed}: its ${plan.actions.length} actions find nothing new: nothing to shrink (\`--known\` shrinks a filed bug's)`
		);
		process.exitCode = 1;
		return;
	}
	const target = signature(bad);
	console.log(`[shrink] seed ${seed}, ${plan.actions.length} actions: [${bad.oracle}] ${target}`);
	// (the signature names the oracle: `known` for a filed bug's)
	const fails = (r: RunResult) => r.broken.some((b) => signature(b) === target);
	const check = (candidates: ReadonlyArray<readonly Action[]>) =>
		Promise.all(candidates.map((a) => ran(a).then((x) => fails(x.result))));
	let { items, runs } = await ddmin(plan.actions, check);
	const a = await ran(items);
	const b = await ran(items, a.worker);
	if (end_pool(pool, 0).failed > 0) process.exitCode = 1;
	const diff = trace_difference(a.result.log, b.result.log);
	const found = a.result.broken.find((k) => signature(k) === target);
	if (found === undefined || diff !== '') {
		console.log(
			found === undefined
				? `[shrink] the shrunk run no longer fails the same way (${runs} runs): a flaky finding`
				: `[shrink] the shrunk run's replay DIFFERS:\n${diff}`
		);
		process.exitCode = 1;
		return;
	}
	const name = slug(found.oracle, target);
	// (as the run took them: on the tabs it had)
	items = a.result.actions;
	const min: Plan = { actions: items, mix: plan.mix, idle: plan.idle };
	mkdirSync(PLANS, { recursive: true });
	const plan_file = join(PLANS, `${name}.min.json`);
	writeFileSync(plan_file, plan_json(seed, min, a.result));
	const gen = GEN?.seed ?? null;
	// (in the gitignored scratch: test/found holds only tests put there on purpose, on a sim/found-*
	// branch, src/ci.ts)
	const test_file = join(import.meta.dirname, '..', '.scratch', 'found', `${name}.test.ts`);
	mkdirSync(join(test_file, '..'), { recursive: true });
	if (!existsSync(test_file))
		writeFileSync(
			test_file,
			regression_test({
				name,
				app: relative(ROOT, APP),
				gen,
				seed,
				plan: min,
				oracle: found.oracle,
				signature: target,
				detail: found.detail,
				actions: items.map(describe)
			})
		);
	console.log(
		[
			`[shrink] ${plan.actions.length} actions to ${items.length}, in ${runs} runs; it replays the same`,
			...items.map((x, i) => `  ${i + 1}. ${describe(x)}`),
			`  [${found.oracle}] ${found.detail.split('\n').join('\n    ')}`,
			"  the trace, last 40 lines (less the network's body chunks):",
			...a.result.log
				.filter((l) => !/ net (chunk|end) /.test(l))
				.slice(-40)
				.map((l) => `    ${l}`),
			`  plan: ${plan_file}  (pnpm sim --app ${APP} --plan ${plan_file} --step ${items.length})`,
			`  test: ${test_file}`
		].join('\n')
	);
}

async function main(): Promise<void> {
	if (SHRINK !== undefined) return shrink(SHRINK);
	if (!existsSync(join(BUILDS[0].output, 'server', 'index.js'))) {
		console.error(
			`no build at ${OUTPUT}: run \`pnpm sim:builds\` (\`--app <dir>\` for another app): its two builds, with deploys (one build leaves the deploy tests skipped)`
		);
		process.exit(2);
	}
	if (BUILDS.length === 1) console.log('[sim] one build: no deploys (`pnpm sim:builds` makes two)');
	if (GUIDED > 0) return guided();
	const started = wall();
	const pool = new Pool(JOBS);
	const seeds = Array.from({ length: RUNS }, (_, i) => FIRST + i);
	// each seed's first run, and its replay (on another worker where there are two)
	const runs = seeds.map(async (seed): Promise<[RunResult, RunResult | null]> => {
		const plan = PLANNED?.plan;
		const first = await pool.run(seed, STEPS, STOP_AT, -1, plan);
		const again = REPLAY ? await pool.run(seed, STEPS, STOP_AT, first.worker, plan) : null;
		return [first.result, again?.result ?? null];
	});
	const results: RunResult[] = [];
	const leaks: Array<{ seed: number; difference: string }> = [];
	let failed = 0;
	let known = 0;
	// reported in seed order, each as soon as it and every seed before it are done
	for (const [i, pending] of runs.entries()) {
		const [res, again] = await pending;
		const seed = seeds[i];
		results.push(res);
		if (OBSERVE !== undefined && res.seen.length > 0) {
			const out: Observed = {
				app: APP,
				seed,
				gen: GEN?.seed,
				plan: { actions: res.actions },
				by: 'sim',
				seen: res.seen
			};
			mkdirSync(OBSERVE, { recursive: true });
			writeFileSync(join(OBSERVE, `${basename(APP)}-${seed}.sim.json`), `${JSON.stringify(out)}\n`);
		}
		let replay = '';
		if (again !== null) {
			results.push(again);
			const diff = trace_difference(res.log, again.log);
			replay = diff === '' ? '  replay: same' : '  replay: DIFFERENT';
			if (diff !== '') leaks.push({ seed, difference: diff });
		}
		const fresh = res.broken.filter((b) => b.oracle !== 'known');
		const mark = fresh.length ? 'FAIL' : res.broken.length ? 'KNWN' : 'ok  ';
		console.log(
			`${mark} seed ${seed}  ${res.actions.length} actions, ${res.steps} loop steps, ${Math.round(res.ms)} ms  faults: ${res.faults.join(',') || 'none'}${res.buggified.length ? `  buggify: ${res.buggified.join(',')}` : ''}${replay}`
		);
		if (STOP_AT !== Infinity) console.log(res.log.join('\n'));
		const leak = leaks.find((l) => l.seed === seed);
		if (leak)
			console.log(
				`  the replay differs (a nondeterminism leak):\n    ${leak.difference.split('\n').join('\n    ')}`
			);
		if (fresh.length) failed++;
		else if (res.broken.length) known++;
		if (res.broken.length) {
			if (fresh.length)
				console.log(res.actions.map((a, i) => `  ${i + 1}. ${describe(a)}`).join('\n'));
			for (const b of res.broken)
				console.log(`  [${b.oracle}] ${b.detail.split('\n').join('\n    ')}`);
		}
	}
	const verdict = end_pool(pool, failed);
	failed = verdict.failed;
	const pool_findings = verdict.findings;
	const covered = new Coverage();
	for (const r of results.filter((_, i) => !REPLAY || i % 2 === 0)) covered.add(r.coverage);
	const coverage = coverage_summary(covered);
	const steps = results.reduce((n, r) => n + r.steps, 0);
	const actions = results.reduce((n, r) => n + r.actions.length, 0);
	const elapsed = wall() - started;
	const summary = {
		app: APP,
		runs: RUNS,
		jobs: JOBS,
		failed,
		known,
		replay_checked: REPLAY,
		replay_leaks: leaks.map((l) => l.seed),
		/** Seeds run again in a fresh worker after theirs ran out of memory (`memory_finding`). */
		reruns: pool.reruns,
		/** The last seed of each worker that died of memory between runs (`memory_finding`). */
		idle_memory_deaths: pool.idle_memory_deaths,
		/** Workers retired with their heap half full: a slow leak shows as this growing. */
		retired: pool.retired,
		loop_steps: steps,
		seconds: Math.round(elapsed / 100) / 10,
		/** Loop steps per real second, over the whole pool (the replay runs included). */
		steps_per_second: Math.round((steps / elapsed) * 1000),
		actions_per_second: Math.round((actions / elapsed) * 10000) / 10,
		coverage,
		/** Each thing a planned action named that its page no longer had (a `--plan` run's). */
		missed: results.filter((_, i) => !REPLAY || i % 2 === 0).flatMap((r) => r.missed),
		seeds_failed: results
			.filter((r, i) => r.broken.length && (!REPLAY || i % 2 === 0))
			.map((r) => ({ seed: r.seed, oracles: r.broken.map((b) => b.oracle) })),
		/** What each failing seed found (not what a filed bug explains), for the scheduled run's
		 *  triage (src/ci.ts): enough to file it, replay it and write its test. */
		findings: results
			.filter((_, i) => !REPLAY || i % 2 === 0)
			.flatMap((r) =>
				r.broken
					.filter((b) => b.oracle !== 'known')
					.map((b) => ({
						seed: r.seed,
						steps: STEPS,
						oracle: b.oracle,
						detail: b.detail,
						faults: r.faults,
						actions: r.actions.map(describe),
						trace_tail: r.log.slice(-40)
					}))
			)
			.concat(
				pool_findings.map((f) => ({
					...f,
					steps: STEPS,
					faults: [],
					actions: [],
					trace_tail: []
				}))
			)
	};
	writeFileSync(
		join(import.meta.dirname, '..', 'results.json'),
		`${JSON.stringify(summary, null, '\t')}\n`
	);
	console.log(
		`\n${RUNS} seeds, ${failed} failed, ${known} known, ${leaks.length} replay leaks, ${JOBS} jobs, ${summary.seconds} s, ${summary.steps_per_second} loop steps/s, ${summary.actions_per_second} actions/s`
	);
	console.log(coverage.line);
	// (not `process.exit`: it cuts a long trace short on a pipe)
	process.exitCode = failed || leaks.length ? 1 : 0;
}

/** What a batch's pool leaves for its verdict (`Pool`). */
export interface PoolOutcome {
	readonly died_between: readonly { seed: number; oracle: string; detail: string }[];
	readonly reruns: readonly number[];
	readonly idle_memory_deaths: readonly number[];
}

/** A batch's failures: its failed seeds (`seeds_failed`), and one more for each finding its pool
 *  makes (a worker dead between runs; workers dead of memory past the limit), with those findings
 *  (test/pool.test.ts). */
export function batch_verdict(
	seeds_failed: number,
	pool: PoolOutcome
): { failed: number; findings: Array<{ seed: number; oracle: string; detail: string }> } {
	const memory = memory_finding(pool.reruns, pool.idle_memory_deaths);
	const findings = [...pool.died_between, ...(memory === null ? [] : [memory])];
	return { failed: seeds_failed + findings.length, findings };
}

/** Ends a mode's pool and says its findings (`batch_verdict`): every mode that runs seeds, so none
 *  drops a worker dead between runs or workers dead of memory. */
function end_pool(pool: Pool, seeds_failed: number): ReturnType<typeof batch_verdict> {
	pool.end();
	const verdict = batch_verdict(seeds_failed, pool);
	for (const f of verdict.findings)
		console.log(`FAIL [${f.oracle}] ${f.detail.split('\n').join('\n    ')}`);
	return verdict;
}

const JOBS = Math.max(
	1,
	Number(arg('--jobs') ?? Math.min(RUNS * (REPLAY ? 2 : 1), availableParallelism() - 1))
);

interface Job {
	seed: number;
	steps: number;
	stop_at: number;
	plan?: Plan;
	/** A worker not to use (the one that ran the seed first), when another is free. */
	avoid: number;
	/** It runs in a worker that has run nothing before it (`worker_death`). */
	fresh?: true;
	resolve(r: { result: RunResult; worker: number }): void;
}

/** A worker's life: waiting for a job, running one, then gone (retired, or dead). */
const worker_life = $machine<{ idle: {}; running: { job: Job }; gone: {} }>()({
	name: 'sim worker',
	initial: 'idle',
	steps: { idle: ['running', 'gone'], running: ['idle', 'gone'], gone: [] }
});

/** A worker process, as the pool uses it (a `fork`ed child; a test's stand-in). */
export interface WorkerProcess {
	send(job: { seed: number; steps: number; stop_at: number; plan?: Plan }): boolean;
	kill(): boolean;
	on(event: 'message', listener: (message: Done) => void): unknown;
	once(event: 'close', listener: (code: number | null, signal: string | null) => void): unknown;
	readonly stderr: { on(event: 'data', listener: (d: Buffer) => void): unknown } | null;
}

/** The hook a worker runs this file's macros through (it runs from source). */
const MACRO_HOOK = fileURLToPath(new URL('../../heisenbench/src/macro-hook.ts', import.meta.url));

/** A worker process running this file with `--worker` and the batch's own options. */
function fork_worker(): WorkerProcess {
	const execArgv = ['--experimental-vm-modules', '--no-warnings', '--import', MACRO_HOOK];
	if (COLLECT) execArgv.push('--expose-gc');
	return fork(import.meta.filename, worker_args(process.argv.slice(2)), {
		execArgv,
		stdio: ['ignore', 'ignore', 'pipe', 'ipc']
	}) as ChildProcess & WorkerProcess;
}

interface Worker {
	readonly id: number;
	readonly child: WorkerProcess;
	readonly life: RunOf<typeof worker_life>;
	/** The seeds whose runs it has finished, in order. */
	readonly ran: number[];
	/** The tail of its stderr. */
	said: string;
	/** Its stderr said it ran out of heap (heard as it came: what follows may push it out of `said`). */
	out_of_heap?: true;
}

/** Stderr's tail a worker keeps, in characters. */
const SAID_KEPT = 4000;

/** A worker's arguments: the batch's own, every one (a worker reads its options as the batch
 *  does: a list of the ones it needs left out `--paths`, `--name` and `--peers`), the batch's
 *  working directory its own. test/pool.test.ts. */
export function worker_args(batch: readonly string[]): string[] {
	return ['--worker', ...batch];
}

/** Worker processes, each running one world at a time (test/pool.test.ts). */
export class Pool {
	readonly #queue: Job[] = [];
	/** Its workers not yet gone. */
	readonly #workers = new Set<Worker>();
	#made = 0;
	readonly #size: number;
	readonly #make: () => WorkerProcess;
	/** The seeds run again in a fresh worker, in that order (`memory_finding`). */
	readonly reruns: number[] = [];
	/** Workers retired by `worker_full`: each one is a worker whose heap filled up, so a leak too
	 *  slow to kill one shows as this number growing. */
	retired = 0;
	/** Workers that died between runs: each a finding, at the last seed it ran (`idle_death`). */
	readonly died_between: Array<{ seed: number; oracle: 'idle_crash'; detail: string }> = [];
	/** The last seed of each worker that died of memory between runs (`memory_finding`). */
	readonly idle_memory_deaths: number[] = [];

	constructor(size: number, make: () => WorkerProcess = fork_worker) {
		this.#size = size;
		this.#make = make;
	}

	run(
		seed: number,
		steps: number,
		stop_at: number,
		avoid = -1,
		plan?: Plan
	): Promise<{ result: RunResult; worker: number }> {
		return new Promise((resolve) => {
			this.#queue.push({ seed, steps, stop_at, plan, avoid, resolve });
			this.#pump();
		});
	}

	#spawn(): Worker {
		const child = this.#make();
		const w: Worker = {
			id: ++this.#made,
			child,
			life: $machine.$run(worker_life),
			ran: [],
			said: ''
		};
		this.#workers.add(w);
		// (what it last wrote to stderr: why it died, if it dies)
		child.stderr?.on('data', (d: Buffer) => {
			const chunk = d.toString();
			if (OUT_OF_HEAP.test(w.said.slice(-100) + chunk)) w.out_of_heap = true;
			w.said = (w.said + chunk).slice(-SAID_KEPT);
		});
		child.on('message', (message: Done) => this.#done(w, message));
		child.once('close', (code, signal) => this.#exited(w, code, signal));
		return w;
	}

	/** Hands queued jobs to free workers. A replay waits for another worker than its first run's
	 *  (one is always busy or can be made, unless the pool has one). A job that needs a fresh worker
	 *  gets a new one, in the room its dead worker left, ahead of every other job waiting there: a
	 *  used worker never takes it (test/pool.test.ts). */
	#pump(): void {
		next: while (this.#queue.length > 0) {
			for (const w of this.#workers) {
				if (w.life.now.kind !== 'idle') continue;
				const at = this.#queue.findIndex((j) => !j.fresh && (j.avoid !== w.id || this.#size === 1));
				if (at === -1) continue;
				this.#send(w, this.#queue.splice(at, 1)[0]);
				continue next;
			}
			const fresh = this.#queue.findIndex((j) => j.fresh);
			if (this.#workers.size >= this.#size) return;
			this.#send(this.#spawn(), this.#queue.splice(Math.max(fresh, 0), 1)[0]);
		}
	}

	/** A worker goes: its process is ended, and its exit is expected. */
	#retire(w: Worker): void {
		if (w.life.now.kind === 'gone') return;
		w.life.$go('gone');
		this.#workers.delete(w);
		w.child.kill();
	}

	#send(w: Worker, job: Job): void {
		w.life.$go('running', { job });
		w.child.send({ seed: job.seed, steps: job.steps, stop_at: job.stop_at, plan: job.plan });
	}

	/** A run's answer: the seed's result (or what broke it), and whether its worker goes on. */
	#done(w: Worker, message: Done): void {
		const now = w.life.now;
		if (now.kind !== 'running') return;
		const job = now.job;
		job.resolve(
			message.hung !== undefined
				? crashed(w, job, message.hung, 'hung')
				: message.result === undefined
					? crashed(w, job, `the run threw: ${message.error}`)
					: { result: message.result, worker: w.id }
		);
		w.ran.push(job.seed);
		// (a hung run's worker ends itself)
		if (message.hung !== undefined) this.#retire(w);
		else if (message.heap !== undefined && worker_full(message.heap)) {
			this.retired++;
			this.#retire(w);
		} else w.life.$move('running', 'idle');
		this.#pump();
	}

	/** A worker's process ended, its pipes closed (all it said and sent read first). A retired one's
	 *  was expected. One that ran out of memory running a seed after other runs gets the seed run
	 *  again in a fresh worker (`worker_death`), said on stderr and counted in `reruns`; one that
	 *  died of memory between runs is counted in `idle_memory_deaths`; any other death between runs
	 *  is a finding (`died_between`). */
	#exited(w: Worker, code: number | null, signal: string | null): void {
		const now = w.life.now;
		if (now.kind === 'gone') return;
		w.life.$go('gone');
		this.#workers.delete(w);
		if (now.kind === 'idle' && memory_death({ signal, out_of_heap: w.out_of_heap }))
			this.idle_memory_deaths.push(w.ran.at(-1) ?? -1);
		else if (now.kind === 'idle')
			this.died_between.push({
				seed: w.ran.at(-1) ?? -1,
				oracle: 'idle_crash',
				detail: idle_death({ code, signal, out_of_heap: w.out_of_heap, said: w.said, seeds: w.ran })
			});
		else if (code === HUNG_EXIT)
			// (its hang report went out before it ended, and its end came first: the report is lost,
			// and the run was still a hang, never a crash of its own)
			now.job.resolve(
				crashed(w, now.job, 'its run hung, and its worker ended before its report came', 'hung')
			);
		else {
			const death = worker_death({
				runs: w.ran.length,
				code,
				signal,
				out_of_heap: w.out_of_heap,
				said: w.said
			});
			if (death.again) {
				console.error(
					`[sim] seed ${now.job.seed}: its worker exited (${code ?? signal}) after ${w.ran.length} other runs; it runs again in a fresh worker`
				);
				this.reruns.push(now.job.seed);
				this.#queue.push({ ...now.job, fresh: true });
			} else now.job.resolve(crashed(w, now.job, death.detail, 'worker_death'));
		}
		this.#pump();
	}

	end(): void {
		for (const w of this.#workers) if (w.life.now.kind === 'idle') this.#retire(w);
	}
}

/** What a worker sends back for a run. */
interface Done {
	result?: RunResult;
	error?: string;
	hung?: string;
	heap?: Heap;
}

/** A run that threw, or whose worker hung or died: the seed's finding, the simulator's own failure
 *  to be triaged like any other, and the pool goes on. */
function crashed(
	w: Worker,
	job: Job,
	why: string,
	oracle = 'crash'
): { result: RunResult; worker: number } {
	return {
		worker: w.id,
		result: {
			seed: job.seed,
			faults: [],
			actions: [],
			broken: [{ oracle, detail: why }],
			steps: 0,
			ms: 0,
			log: [`${oracle}: ${why.split('\n')[0]}`],
			buggified: [],
			coverage: { steps: {}, points: {} },
			wire: [],
			idle: job.plan?.idle ?? true,
			seen: [],
			missed: []
		}
	};
}

/** A throw while no world runs (`world_running`: `World.running`) ends a worker: `end` gets one
 *  marked line that names it (`died_line`, which the pool's findings are named by), whatever other
 *  listener a module keeps. While a world runs, its own handlers hear every throw as the run's
 *  finding, and the worker goes on (test/pool.test.ts). */
export function die_of(
	error: unknown,
	world_running: () => boolean,
	end: (line: string) => void
): void {
	if (world_running()) return;
	end(died_line(error));
}

/** A worker: runs the seeds it is sent, one at a time, and sends each result back. */
function worker(): void {
	// (the pool went away: nothing more will come)
	process.on('disconnect', () => process.exit(0));
	for (const event of ['uncaughtException', 'unhandledRejection'] as const)
		process.on(event, (error: unknown) =>
			die_of(
				error,
				() => World.running(),
				(line) => {
					writeSync(2, `${line}\n`);
					process.exit(1);
				}
			)
		);
	process.on('message', (job: { seed: number; steps: number; stop_at: number; plan?: Plan }) => {
		// THE WATCHDOG (src/watchdog.ts): a run whose loop has run no task for HANG_MS of real time
		// is hung. What it was waiting on goes back as its finding, and the worker ends: its host is
		// in a state no next run should meet.
		running = null;
		const dog = new Watchdog(HANG_MS, real_ms());
		const watchdog = real_interval(() => {
			if (!dog.hung(running?.loop.ran ?? -1, real_ms())) return;
			clearRealInterval(watchdog);
			// (the pool ends the worker once it has the report; it ends itself only when the report
			// could not go, or the pool never answered: a report that raced its own exit was filed as
			// a crash, #2263)
			process.send!({ hung: hung_report(job.seed) }, (error) => {
				if (error) process.exit(HUNG_EXIT);
				else real_timeout(() => process.exit(HUNG_EXIT), HUNG_REPORT_MS);
			});
		}, 1000);
		timed(job.seed, job.steps, job.stop_at ?? Infinity, job.plan).then(
			(result) => {
				clearRealInterval(watchdog);
				process.send!({ result, heap: heap_now() });
			},
			(error: unknown) => {
				clearRealInterval(watchdog);
				process.send!({ error: String((error as Error)?.stack ?? error), heap: heap_now() });
			}
		);
	});
}

/** This worker's heap, as it stands. */
function heap_now(): Heap {
	return { used: process.memoryUsage().heapUsed, limit: getHeapStatistics().heap_size_limit };
}

/** A hung run's worker's exit code (the pool reads one it hears before the report as a hang). */
const HUNG_EXIT = 3;

/** Real ms a hung run's worker waits for the pool to end it once its report went out. */
const HUNG_REPORT_MS = 10_000;

/** Real ms a run's loop may run no task before the run is called hung. */
const HANG_MS = Number(arg('--hang-ms') ?? 60_000);

/** The host's real clock in ms (a run replaces `Date` and `performance.now` with its own). */
const real_ms = (): number => Number(process.hrtime.bigint() / 1_000_000n);

/** The world of the run in progress (for a hung run's report). */
let running: World | null = null;

/** A hung run's first line: the action it hung in, said as every finding says when it was seen
 *  (`after <action>: `, which its signature leaves out), then where the loop stood. `actions` are
 *  the trace's action lines (`<ms> # action <n>: <action>`). */
export function hung_head(
	seed: number,
	now: number,
	ran: number,
	actions: readonly string[]
): string {
	const last = actions.at(-1)?.replace(/^.*? # action \d+: /, '');
	return `${last === undefined ? '' : `after ${last}: `}seed ${seed}: hung at virtual ${now} ms, ${ran} loop steps, ${actions.length} actions begun`;
}

/** What a hung run was doing: where it stood, what was queued, what was on the wire, the trace's
 *  tail, and each tab's machine moves (`__ogygia_moves`, with rules on). */
function hung_report(seed: number): string {
	const w = running;
	if (w === null) return `seed ${seed}: hung before its world was made`;
	const lines: string[] = [];
	lines.push(
		hung_head(
			seed,
			w.loop.now,
			w.loop.ran,
			w.loop.log.filter((l) => l.includes(' # action '))
		)
	);
	const queued = w.loop.queued();
	lines.push(`queued tasks (${queued.length}), first 20:`);
	for (const t of queued.slice(0, 20)) lines.push(`  ${t.at} ${t.realm} ${t.label}`);
	const wire = w.network.exchanges.filter((e) => e.status === 'pending');
	lines.push(`requests with no answer yet (${wire.length}):`);
	for (const e of wire.slice(-20)) lines.push(`  ${e.id} ${e.from} ${e.method} ${e.url}`);
	lines.push(
		`host real timers at the last settle: ${w.loop.real_timers}, settles that gave up: ${w.loop.stalls}`
	);
	lines.push(`host resources now: ${process.getActiveResourcesInfo().join(', ')}`);
	lines.push('trace tail:', ...w.loop.log.slice(-40).map((l) => `  ${l}`));
	for (const v of w.browsers.visitors)
		for (const t of v.tabs) {
			const win = t.page.mainFrame.window as unknown as { __ogygia_moves?: () => string };
			const moves = win.__ogygia_moves?.().split('\n').slice(-15) ?? [];
			lines.push(`${v.name} ${t.name} ${t.page.mainFrame.url}: last machine moves:`);
			lines.push(...moves.map((m) => `  ${m}`));
		}
	return lines.join('\n');
}

if (import.meta.main) {
	if (process.argv.includes('--worker')) worker();
	else await main();
}
