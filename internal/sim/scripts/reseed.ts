/**
 * RESEED (#2962): a fork's stream is keyed by its parent's key and its name, not by XOR, so every
 * seed draws another run than it did. This finds, for each kept test that pins a seed, a seed that
 * does under today's streams what the old seed did under the old ones, and prints old -> new.
 *
 *   node --experimental-vm-modules --no-warnings scripts/reseed.ts fingerprint --src <dir>
 *   node --experimental-vm-modules --no-warnings scripts/reseed.ts search [--only <id>] [--from 1] [--tries 400]
 *
 * `fingerprint` replays each target's old seed with the simulator in `<dir>` (a copy of `src/` at
 * the same depth, its `rng.ts` the old one: `internal/.sim-old/src`), and writes what that run
 * did to `.scratch/reseed/<id>.json`. `search` tries seeds from `--from` until one's run does all
 * of it again and still passes the test's own assertion. The old copy, from `internal/sim`:
 *
 *   mkdir -p ../.sim-old && cp -R src ../.sim-old/src && ln -s ../sim/node_modules ../.sim-old/node_modules
 *   git show 010d87ff7:internal/sim/src/rng.ts > ../.sim-old/src/rng.ts
 *
 * What a run did, for a run target: every machine step it took, every buggify point that fired,
 * each fault class its swarm turned on, and each page a tab stood on at an action's end. A seed
 * that does all of that again takes the same paths through ogygia as the old seed did. A case
 * target is a test that builds its own world: its seed only times the network, and the test says
 * the case it is for, which is the search's whole question.
 */
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const SIM = resolve(import.meta.dirname, '..');
const ROOT = resolve(SIM, '..', '..');
const PALAESTRA = join(ROOT, 'apps', 'palaestra');
const OUTPUT = join(PALAESTRA, '.svelte-kit', 'output');
const OUT = join(SIM, '.scratch', 'reseed');

function arg(flag: string): string | undefined {
	const at = process.argv.indexOf(flag);
	return at === -1 ? undefined : process.argv[at + 1];
}

/** The simulator's modules a target uses, from `src` (today's, or an old copy). */
interface Sim {
	readonly cli: typeof import('../src/cli.ts');
	readonly world: typeof import('../src/world.ts');
	readonly oracles: typeof import('../src/oracles.ts');
	readonly ci: typeof import('../src/ci.ts');
	readonly workload: typeof import('../src/workload.ts');
	readonly gen: typeof import('../src/gen.ts');
}

async function load(src: string): Promise<Sim> {
	process.env.SIM_APP = PALAESTRA;
	return {
		cli: await import(join(src, 'cli.ts')),
		world: await import(join(src, 'world.ts')),
		oracles: await import(join(src, 'oracles.ts')),
		ci: await import(join(src, 'ci.ts')),
		workload: await import(join(src, 'workload.ts')),
		gen: await import(join(src, 'gen.ts'))
	};
}

type Plan = import('../src/cli.ts').Plan;
type RunResult = import('../src/cli.ts').RunResult;

/** A test that pins `run(seed, steps, …, plan)`; `passes` is its own assertion. */
interface RunTarget {
	readonly kind: 'run';
	readonly id: string;
	readonly test: string;
	readonly seed: number;
	readonly steps: number;
	/** The plan it replays; absent, the seed draws its workload. A plan the test did not have is the
	 *  ordering its account names, pinned: the seed that drew it once draws another now. Absent with
	 *  no `needs`, a reseeded run replays the old seed's actions as a plan. */
	readonly plan?: Plan;
	/** It deploys: it needs the app's two builds (`pnpm sim:builds`). */
	readonly deploys?: true;
	/** What its bug needs a run to do, from the test's own account of it (an island file stalled
	 *  midway as its tab goes offline: a stall, its wake failing offline, and armed again). A seed
	 *  must do all of it. With the test's own plan, the seed that also does the most of what the old
	 *  seed did is kept (all of it: found; else the nearest, with what it does not do again). */
	readonly needs?: readonly string[];
	/** Its plan is new, the ordering its account names: the old seed's run is no measure for it. */
	readonly pinned?: true;
	/** How many seeds it keeps (each one of the orderings it was found in). */
	readonly count?: number;
	readonly passes: (res: RunResult, sim: Sim) => boolean;
}

/** A test that builds its own world: `case` is the case it says it is for. */
interface CaseTarget {
	readonly kind: 'case';
	readonly id: string;
	readonly test: string;
	readonly seed: number;
	readonly case: (sim: Sim, seed: number) => Promise<boolean>;
}

/** A test that needs a generated app of some shape (`GEN`): `shape` is what it needs of the app a
 *  seed draws, the pages it then names, or null when the app has no such shape. A shape names only
 *  what the page's HTML holds (a held region in a hole comes later), and what the test reads first. */
interface GenTarget {
	readonly kind: 'gen';
	readonly id: string;
	readonly test: string;
	readonly seed: number;
	readonly shape: (gen: Sim['gen'], seed: number) => string[] | null;
}

type Target = RunTarget | CaseTarget | GenTarget;
type Node = import('../src/gen.ts').GenNode;

/** `n` and every region under it, depth first. */
const walk = (n: Node): Node[] => [n, ...n.children.flatMap(walk)];

/** Each thing a run did that a reseeded run must do again. */
export function fingerprint(res: RunResult, extra: readonly string[] = []): string[] {
	const pages = new Set<string>();
	for (const l of res.log) {
		const m = / # tab-\d+ https:\/\/app\.test(\/\S*) dom /.exec(l);
		if (m) pages.add(`page ${m[1]}`);
	}
	return [
		...Object.keys(res.coverage.steps).map((s) => `step ${s}`),
		...Object.entries(res.coverage.points)
			.filter(([, p]) => p.fired > 0)
			.map(([p]) => `buggify ${p}`),
		...res.faults.map((f) => `fault ${f}`),
		...res.wire
			.filter((w) => !w.path.startsWith('/_app/'))
			.map((w) => `wire ${w.kind} ${w.method} ${w.path.split('?')[0]}`),
		...pages,
		...res.actions.flatMap((a) => (a.kind === 'background' ? [`behind ${a.path}`] : [])),
		...extra
	].sort();
}

const none_of = (sig: string) => (res: RunResult, sim: Sim) =>
	res.broken.filter((b) => b.oracle !== 'known' && sim.ci.signature(b) === sig).length === 0;
const none_signed = (sig: string) => (res: RunResult, sim: Sim) =>
	res.broken.filter((b) => sim.ci.signature(b) === sig).length === 0;
const clean = (res: RunResult) => res.broken.length === 0;

const OUT_OPTS = { builds: [{ id: 'v1', output: OUTPUT }] };

/** test/left-document.node.test.ts › its SEED: a stalled answer still on its way as the tab leaves. */
async function left_slow_aborted(sim: Sim, seed: number): Promise<boolean> {
	const world = await sim.world.World.make({
		seed,
		...OUT_OPTS,
		faults: new Set(['stall']),
		rates: { stall: 1 }
	});
	try {
		const tab = world.tab(world.visitor('v'));
		await world.go(tab, 'goto', '/');
		await world.quiesce();
		const first = tab.page.mainFrame.window as unknown as Window;
		void first
			.fetch('/?slow')
			.then((r) => r.text())
			.catch(() => undefined);
		await world.go(tab, 'back');
		return world.network.exchanges.find((e) => e.url.endsWith('/?slow'))?.status === 'aborted';
	} finally {
		await world.end();
	}
}

/** test/left-document.node.test.ts › its SEED: both stalled imports still on their way as it leaves. */
async function left_imports_aborted(sim: Sim, seed: number): Promise<boolean> {
	const world = await sim.world.World.make({
		seed,
		...OUT_OPTS,
		faults: new Set(['stall']),
		rates: { stall: 1 }
	});
	try {
		const tab = world.tab(world.visitor('v'));
		await world.go(tab, 'goto', '/');
		await world.quiesce();
		const doc = tab.page.mainFrame.document as unknown as Document;
		for (const type of ['', 'module']) {
			const s = doc.createElement('script');
			if (type) s.type = type;
			s.textContent = `import('/_app/immutable/left-${type || 'classic'}.js')`;
			doc.body.append(s);
		}
		await world.loop.run(50);
		await world.go(tab, 'back');
		const st = world.network.exchanges.filter((e) => e.url.includes('/left-')).map((e) => e.status);
		return st.length === 2 && st.every((x) => x === 'aborted');
	} finally {
		await world.end();
	}
}

/** A navigation started with no wait whose page's own answer is still on its way. */
async function download_pending(
	sim: Sim,
	seed: number,
	how: 'reload' | 'goto',
	path: string
): Promise<boolean> {
	const world = await sim.world.World.make({
		seed,
		...OUT_OPTS,
		faults: new Set(['stall']),
		rates: { stall: 1 }
	});
	try {
		const tab = world.tab(world.visitor('v'));
		await world.go(tab, 'goto', '/');
		await world.quiesce();
		await world.start(tab, how, path, 0);
		return tab.awaiting;
	} finally {
		await world.end();
	}
}

/** The steps ledger's saved plans on the palaestra (`steps.json` `sweep.plans`): each must still
 *  reach the steps it names (src/sweep.ts). */
const SWEEP_PLANS: readonly RunTarget[] = (
	JSON.parse(readFileSync(join(SIM, 'steps.json'), 'utf8')) as {
		sweep: { plans: { app: string | number; plan: string; reaches: string[] }[] };
	}
).sweep.plans
	.filter((p) => p.app === 'palaestra')
	.map((p) => {
		const saved = JSON.parse(readFileSync(join(ROOT, p.plan), 'utf8')) as {
			seed: number;
			steps: number;
			plan: Plan;
		};
		return {
			kind: 'run',
			id: `sweep-${p.plan
				.split('/')
				.at(-1)!
				.replace(/\.json$/, '')}`,
			test: p.plan,
			seed: saved.seed,
			steps: saved.steps,
			plan: saved.plan,
			pinned: true,
			needs: p.reaches.map((r) => `step ${r}`),
			passes: () => true
		};
	});

const TARGETS: readonly Target[] = [
	...SWEEP_PLANS,
	{
		kind: 'run',
		id: 'back-after-plan',
		test: 'test/found/back-after-called-off-hand-off.test.ts',
		seed: 231920983,
		steps: 3,
		pinned: true,
		plan: {
			actions: [
				{ kind: 'goto', tab: 0, path: '/forms' },
				{ kind: 'click', tab: 0, nth: 0, names: ['link /dashboard/orders'] },
				{ kind: 'back', tab: 0 }
			]
		},
		needs: ['buggify router.commit-throws', 'fault stall', 'page /forms'],
		passes: none_of('4a8aa8124c')
	},
	{
		kind: 'run',
		id: 'reference-batch-plan',
		test: 'test/found/reference-batch-refused.test.ts',
		seed: 1000067438,
		steps: 2,
		pinned: true,
		plan: {
			actions: [
				{ kind: 'goto', tab: 0, path: '/' },
				{ kind: 'click', tab: 0, nth: 0, names: ['link /ooo'] }
			]
		},
		needs: ['buggify batch.refused', 'page /ooo'],
		passes: none_of('5244410f1f')
	},
	{
		kind: 'run',
		id: 'same-page-plan',
		test: 'test/found/same-page-click-batch-in-flight.test.ts',
		seed: 1000056352,
		steps: 2,
		pinned: true,
		plan: {
			actions: [
				{ kind: 'goto', tab: 0, path: '/ooo' },
				{ kind: 'click', tab: 0, nth: 0, names: ['link /ooo'] }
			]
		},
		needs: ['page /ooo', 'step batch stream: streaming -> cancelled'],
		passes: none_of('e74f8a3661')
	},
	{
		kind: 'run',
		id: 'stalled-plan',
		test: 'test/found/stalled-island-file-offline.test.ts',
		seed: 1000012883,
		steps: 3,
		count: 6,
		pinned: true,
		plan: {
			actions: [
				{ kind: 'goto', tab: 0, path: '/' },
				{ kind: 'offline', tab: 0 },
				{ kind: 'online', tab: 0 }
			]
		},
		needs: ['fault stall', 'step wake: waking -> offline', 'step wake: offline -> armed'],
		passes: (res) => res.broken.filter((b) => b.oracle === 'islands-wake').length === 0
	},
	{
		kind: 'gen',
		id: 'gen-held-region-repaint-sheet',
		test: 'test/found/held-region-repaint-sheet.test.ts',
		seed: 25,
		shape: (gen, seed) => {
			for (const p of gen.plan(seed)) {
				const held = p.roots.flatMap(walk).find((n) => n.kind === 'held');
				const island = p.roots.find((n) => n.children.includes(held!));
				if (
					held?.host === 'page' &&
					held.style &&
					island?.kind === 'island' &&
					(island.wake === 'load' || island.wake === 'idle')
				)
					return [p.path];
			}
			return null;
		}
	},
	{
		kind: 'gen',
		id: 'gen-held-region-sheet-kept',
		test: 'test/found/held-region-sheet-kept.test.ts',
		seed: 194,
		shape: (gen, seed) => {
			if (!gen.router_plan(seed)) return null;
			const under_hole = (n: Node): boolean =>
				n.children.some(
					(c) => (n.kind === 'hole' && walk(c).some((d) => d.kind === 'held')) || under_hole(c)
				);
			const first = (p: { roots: readonly Node[] }): Node | undefined => {
				const h = p.roots.flatMap(walk).find((n) => n.kind === 'held');
				return h && p.roots.includes(h) && h.host === 'page' && !p.roots.some(under_hole)
					? h
					: undefined;
			};
			const pages = gen.plan(seed);
			const plain = pages.find((p) => first(p)?.style === undefined && first(p) !== undefined);
			const styled = pages.find((p) => first(p)?.style === true);
			return plain && styled ? [plain.path, styled.path] : null;
		}
	},
	{
		kind: 'gen',
		id: 'gen-kit-mounted-peer-island-wakes',
		test: 'test/found/kit-mounted-peer-island-wakes.test.ts',
		seed: 7,
		shape: (gen, seed) => {
			if (gen.router_plan(seed)) return null;
			const peer = gen.peer_plan(seed, gen.plan(seed));
			if (peer?.mount !== 'kit') return null;
			const q0 = peer.pages.find((p) => p.path === '/q0');
			return q0?.roots.some((n) => n.kind === 'island' && n.wake === 'load') ? ['/peer/q0'] : null;
		}
	},
	{
		kind: 'gen',
		id: 'gen-nested-island-drift',
		test: 'test/found/nested-island-drift.test.ts',
		seed: 422,
		shape: (gen, seed) => {
			for (const p of gen.plan(seed))
				for (const n of p.roots.flatMap(walk))
					if (
						n.kind === 'island' &&
						n.wake === 'idle' &&
						n.children.some(
							(c) => c.kind === 'island' && c.wake === 'idle' && c.thirdParty === 'text'
						)
					)
						return [p.path];
			return null;
		}
	},
	{
		kind: 'case',
		id: 'hidden-tab-runtime-on-wire',
		test: 'test/hidden-tab.node.test.ts › its islands are not judged asleep while its runtime is still on the wire',
		seed: 5,
		case: async (sim, seed) => {
			const world = await sim.world.World.make({
				seed,
				...OUT_OPTS,
				secret: 'sim-secret',
				faults: new Set(['duplicate', 'tamper', 'stall']),
				horizon: 180_000,
				buggify: { on: 0.3, fires: 0.2 },
				idle: true
			});
			try {
				const v = world.visitor('v');
				await world.go(world.tab(v), 'goto', '/');
				await sim.workload.act(
					world,
					v,
					{ kind: 'background', path: '/context/lake' },
					'https://app.test'
				);
				const doc = v.tabs[1].page.mainFrame.document as unknown as Document;
				return doc.readyState === 'interactive' && world.network.busy();
			} finally {
				await world.end();
			}
		}
	},
	{
		kind: 'case',
		id: 'left-document-seed',
		test: 'test/left-document.node.test.ts › SEED (never hears the answer…; says nothing of an import its unload failed…)',
		seed: 41,
		case: async (sim, seed) =>
			(await left_slow_aborted(sim, seed)) && (await left_imports_aborted(sim, seed))
	},
	{
		kind: 'case',
		id: 'left-document-reload-stalls',
		test: 'test/left-document.node.test.ts › is left as the navigation replaces its window… (#2078)',
		seed: 3,
		case: (sim, seed) => download_pending(sim, seed, 'reload', '/')
	},
	{
		kind: 'case',
		id: 'nowhere-to-go-page-on-way',
		test: 'test/superseded-navigation.node.test.ts › calls off no navigation on its way: its page comes',
		seed: 5,
		case: (sim, seed) => download_pending(sim, seed, 'goto', '/plain')
	},
	{
		kind: 'run',
		id: 'behind-before-first-frame',
		test: 'test/found/behind-before-first-frame.test.ts › is equal to a fresh load behind another tab (a4fa20c57b)',
		seed: 13,
		steps: 6,
		plan: {
			actions: [
				{ kind: 'open', path: '/nested-css' },
				{ kind: 'reload', tab: 1 },
				{ kind: 'reload', tab: 1 },
				{ kind: 'goto', tab: 1, path: '/island-foreign-edit' },
				{ kind: 'goto', tab: 1, path: '/head-budget/via-factory' },
				{ kind: 'hurry', tab: 0, nth: 806, next: 132, after: 300, names: ['link /', 'link /data'] }
			],
			idle: false
		},
		needs: ['page /head-budget/via-factory'],
		passes: none_signed('a4fa20c57b')
	},
	{
		kind: 'run',
		id: 'behind-after-back',
		test: 'test/found/behind-before-first-frame.test.ts › …after a back it was shown for (#2092, f92b8ce3c6)',
		seed: 82,
		steps: 5,
		plan: {
			actions: [
				{ kind: 'open', path: '/head-budget/via-factory' },
				{ kind: 'background', path: '/load-scheduler' },
				{ kind: 'goto', tab: 2, path: '/held-in-held' },
				{ kind: 'back', tab: 2 },
				{ kind: 'click', tab: 1, nth: 940 }
			],
			idle: true
		},
		needs: ['behind /load-scheduler'],
		passes: none_signed('f92b8ce3c6')
	},
	{
		kind: 'run',
		id: 'class-given-up',
		test: 'test/found/class-given-up-keeps-server-html.test.ts',
		seed: 1000047266,
		steps: 1,
		plan: { actions: [{ kind: 'click', tab: 0, nth: 485, names: ['link /ctx-nav'] }], idle: true },
		needs: [
			'step import-again: fresh -> failed',
			'step wire class: flying -> gone',
			'step page class: loading -> settled'
		],
		passes: none_signed('b770198b9a')
	},
	{
		kind: 'run',
		id: 'deploy-recovery-waits',
		test: 'test/found/deploy-recovery-waits.test.ts',
		seed: 920000075,
		steps: 2,
		deploys: true,
		plan: {
			actions: [
				{ kind: 'deploy' },
				{ kind: 'goto', tab: 0, path: '/remote-seed-gate/page-script-reader' }
			],
			idle: true
		},
		needs: ['page /remote-seed-gate/page-script-reader'],
		passes: clean
	},
	{
		kind: 'run',
		id: 'empty-region-plan',
		test: 'test/found/empty-region-by-design.test.ts › a region that wakes when seen, in a tab opened behind (/empty-region)',
		seed: 1000075656,
		steps: 2,
		plan: {
			actions: [
				{ kind: 'goto', tab: 0, path: '/' },
				{ kind: 'background', path: '/empty-region' }
			]
		},
		needs: ['behind /empty-region'],
		passes: clean
	},
	{
		kind: 'run',
		id: 'empty-region-slot',
		test: 'test/found/empty-region-by-design.test.ts › seed 1000077935 (/empty-region/slot)',
		seed: 1000077935,
		steps: 2,
		pinned: true,
		plan: {
			actions: [
				{ kind: 'goto', tab: 0, path: '/' },
				{ kind: 'background', path: '/empty-region/slot' }
			]
		},
		needs: ['behind /empty-region/slot'],
		passes: clean
	},
	{
		kind: 'run',
		id: 'empty-region-last',
		test: 'test/found/empty-region-by-design.test.ts › seed 1000075674 (/empty-region/last)',
		seed: 1000075674,
		steps: 2,
		pinned: true,
		plan: {
			actions: [
				{ kind: 'goto', tab: 0, path: '/' },
				{ kind: 'background', path: '/empty-region/last' }
			]
		},
		needs: ['behind /empty-region/last'],
		passes: clean
	},
	{
		kind: 'run',
		id: 'empty-region-flex',
		test: 'test/found/empty-region-by-design.test.ts › seed 1000075682 (/empty-region/flex)',
		seed: 1000075682,
		steps: 1,
		pinned: true,
		plan: { actions: [{ kind: 'goto', tab: 0, path: '/empty-region/flex' }] },
		needs: ['page /empty-region/flex'],
		passes: clean
	},
	{
		kind: 'run',
		id: 'empty-region-style-byte',
		test: 'test/found/empty-region-by-design.test.ts › seed 1000075678 (/shared-page-module)',
		seed: 1000075678,
		steps: 1,
		pinned: true,
		plan: { actions: [{ kind: 'goto', tab: 0, path: '/shared-page-module' }] },
		needs: ['tampered GET /shared-page-module'],
		passes: clean
	},
	{
		kind: 'run',
		id: 'empty-title',
		test: 'test/found/empty-title.test.ts',
		seed: 4,
		steps: 2,
		pinned: true,
		plan: {
			actions: [
				{ kind: 'goto', tab: 0, path: '/bench-cms/holes' },
				{ kind: 'click', tab: 0, nth: 58, names: ['link /bench-cms/holes/top/5/8'] }
			]
		},
		needs: ['page /bench-cms/holes/top/5/8'],
		passes: clean
	},
	{
		kind: 'run',
		id: 'form-save-selector',
		test: 'test/found/form-save-selector.test.ts',
		seed: 1000038402,
		steps: 2,
		plan: {
			actions: [
				{ kind: 'click', tab: 0, nth: 751, names: ['link /forms'] },
				{ kind: 'click', tab: 0, nth: 701, names: ['link /ctx-nav'] }
			],
			idle: false
		},
		needs: ['page /forms', 'page /ctx-nav'],
		passes: none_signed('7a09309b1d')
	},
	{
		kind: 'run',
		id: 'forward-nowhere-to-go',
		test: 'test/found/forward-nowhere-to-go.test.ts',
		seed: 346200287,
		steps: 10,
		plan: {
			actions: [
				{ kind: 'back', tab: 0 },
				{ kind: 'forward', tab: 0 },
				{ kind: 'online', tab: 0 },
				{ kind: 'back', tab: 0 },
				{ kind: 'goto', tab: 0, path: '/prefetch' },
				{ kind: 'reload', tab: 0 },
				{
					kind: 'eager',
					tab: 0,
					path: '/seed-shape',
					nth: 95,
					after: 300,
					names: ['button og-region "n:0"']
				},
				{ kind: 'reload', tab: 0 },
				{ kind: 'goto', tab: 0, path: '/hole-kept/b' },
				{ kind: 'forward', tab: 0 }
			],
			idle: true
		},
		needs: ['page /hole-kept/b'],
		passes: none_signed('dddc0896e5')
	},
	{
		kind: 'run',
		id: 'hole-answer-changed-markup',
		test: 'test/found/hole-answer-changed-markup.test.ts',
		seed: 346199490,
		steps: 7,
		plan: {
			actions: [
				{ kind: 'open', path: '/island-children' },
				{ kind: 'open', path: '/router-links' },
				{ kind: 'click', tab: 2, nth: 3, names: ['link /about @1'] },
				{ kind: 'click', tab: 2, nth: 428, names: ['link / @1'] },
				{ kind: 'click', tab: 2, nth: 36, names: ['link /'] },
				{ kind: 'click', tab: 2, nth: 876, names: ['link /'] },
				{ kind: 'goto', tab: 2, path: '/frame-batch' }
			],
			idle: true
		},
		needs: ['tampered GET /__ogygia__', 'page /frame-batch'],
		passes: none_signed('6ac8849d58')
	},
	{
		kind: 'run',
		id: 'hydration-fails-on-purpose',
		test: 'test/found/hydration-fails-on-purpose.test.ts',
		seed: 30,
		steps: 3,
		plan: {
			actions: [
				{ kind: 'open', path: '/hole-kit-rebuild' },
				{ kind: 'goto', tab: 1, path: '/remote-seed-gate/island-in-lake' },
				{ kind: 'back', tab: 1 }
			],
			idle: true
		},
		needs: ['page /hole-kit-rebuild'],
		passes: none_signed('ebdaa71b07')
	},
	{
		kind: 'run',
		id: 'left-region-query-refresh',
		test: 'test/found/left-region-query-refresh.test.ts',
		seed: 320519035,
		steps: 3,
		plan: {
			actions: [
				{ kind: 'click', tab: 0, nth: 638, names: ['link /data'] },
				{
					kind: 'press',
					tab: 0,
					nth: 190,
					names: ['button og-region "bump +1 (command → refresh)"']
				},
				{ kind: 'back', tab: 0 }
			],
			idle: false
		},
		needs: ['fault stall', 'page /data', 'step interaction-arming: armed -> woken'],
		passes: (res) => res.broken.filter((b) => b.oracle === 'page-errors').length === 0
	},
	{
		kind: 'run',
		id: 'nested-hole-imported',
		test: 'test/found/nested-hole-imported.test.ts',
		seed: 20004,
		steps: 2,
		plan: {
			actions: [
				{ kind: 'goto', tab: 0, path: '/prefetch' },
				{ kind: 'click', tab: 0, nth: 526 }
			]
		},
		needs: ['page /nested'],
		passes: none_signed('12a16ab7f3')
	},
	{
		kind: 'run',
		id: 'preload-gone-after-deploy',
		test: 'test/found/preload-gone-after-deploy.test.ts',
		seed: 940000092,
		steps: 9,
		deploys: true,
		plan: {
			actions: [
				{ kind: 'open', path: '/nav-batch' },
				{ kind: 'click', tab: 0, nth: 733, names: ['link /about'] },
				{ kind: 'away', tab: 1, nth: 647, ms: 20000, names: ['link /plain'] },
				{ kind: 'open', path: '/dup' },
				{ kind: 'click', tab: 0, nth: 366, names: ['link /data'] },
				{
					kind: 'outage',
					tab: 0,
					during: 'press',
					nth: 491,
					after: 500,
					lasts: 120000,
					names: ['button og-region "bump +1 (command → refresh)"']
				},
				{ kind: 'deploy' },
				{ kind: 'forward', tab: 1 },
				{ kind: 'away', tab: 1, nth: 112, ms: 20000, names: ['link /nested'] }
			],
			idle: true
		},
		needs: ['page /nested'],
		passes: none_signed('73b3398100')
	},
	{
		kind: 'run',
		id: 'refused-batches-leave-a-try',
		test: 'test/found/refused-batches-leave-a-try.test.ts',
		seed: 1000078442,
		steps: 1,
		pinned: true,
		plan: { actions: [{ kind: 'open', path: '/bench-cms/holes' }] },
		needs: ['buggify batch.refused', 'page /bench-cms/holes'],
		passes: (res) => res.broken.filter((b) => b.oracle === 'waste').length === 0
	},
	{
		kind: 'run',
		id: 'ssr-hydrate-9eeb6d',
		test: 'test/found/ssr-hydrate-9eeb6d.test.ts',
		seed: 1,
		steps: 4,
		plan: {
			actions: [
				{ kind: 'background', path: '/soft-race' },
				{
					kind: 'twice',
					tab: 1,
					nth: 37,
					after: 20,
					names: ['button og-region "refresh (0)"', 'button og-region "refresh (1)"']
				},
				{ kind: 'click', tab: 1, nth: 333, names: ['link /plain'] },
				{ kind: 'back', tab: 1 }
			],
			idle: false
		},
		needs: ['behind /soft-race'],
		passes: none_signed('da58530875')
	}
];

/** Runs `t` from `seed` (with `plan`, else its own); what it did. */
async function run_target(
	sim: Sim,
	t: RunTarget,
	seed: number,
	plan = t.plan
): Promise<{ res: RunResult; did: string[] }> {
	const tampered = new Set<string>();
	const res = await sim.cli.run(
		seed,
		t.steps,
		Infinity,
		async (world) => {
			for (const e of world.network.exchanges)
				if (e.tampered) tampered.add(`tampered ${e.method} ${new URL(e.url).pathname}`);
		},
		plan
	);
	return { res, did: fingerprint(res, [...tampered]) };
}

const two_builds = (): boolean =>
	existsSync(join(PALAESTRA, '.svelte-kit', 'sim-builds', 'v2', 'server', 'index.js'));

/** What a chunk of a target's search found: the first seed that matched, else the closest. */
/** The nearest seed as a pick, or null. */
const nearest = (near: Chunk['near']): number[] | null => (near === null ? null : [near.seed]);

interface Chunk {
	readonly found: number[];
	/** The seed that does what its bug needs and the most of what the old seed did, and the rest. */
	readonly near: { readonly seed: number; readonly missing: string[] } | null;
	/** The seed closest to doing what its bug needs, when none did. */
	readonly best: { readonly seed: number; readonly missing: string[] } | null;
}

/** Tries `t` from seeds `from` to `from + tries - 1` in this process, until `want` match. A search
 *  runs each chunk in a process of its own: a run's worlds are never collected, so one process for
 *  every seed runs out of memory. */
async function chunk(
	sim: Sim,
	t: Target,
	from: number,
	tries: number,
	want: number
): Promise<Chunk> {
	const old = existsSync(join(OUT, `${t.id}.json`))
		? (JSON.parse(readFileSync(join(OUT, `${t.id}.json`), 'utf8')) as {
				did?: string[];
				plan?: Plan;
			})
		: {};
	const found: number[] = [];
	let near: Chunk['near'] = null;
	let best: Chunk['best'] = null;
	for (let seed = from; seed < from + tries && found.length < want; seed++) {
		try {
			if (t.kind === 'gen') {
				if (t.shape(sim.gen, seed) !== null) found.push(seed);
				continue;
			}
			if (t.kind === 'case') {
				if (await t.case(sim, seed)) found.push(seed);
				continue;
			}
			const { res, did: done } = await run_target(
				sim,
				t,
				seed,
				t.plan ?? (t.needs ? undefined : old.plan)
			);
			const did = new Set(done);
			const lacks = (t.needs ?? []).filter((d) => !did.has(d));
			const measured = !t.pinned && (t.plan !== undefined || t.needs === undefined);
			const missing = measured ? (old.did ?? []).filter((d) => !did.has(d)) : [];
			if (lacks.length === 0 && t.passes(res, sim)) {
				if (missing.length === 0) found.push(seed);
				else if (near === null || missing.length < near.missing.length) near = { seed, missing };
			} else if (best === null || lacks.length < best.missing.length)
				best = { seed, missing: lacks };
		} catch (e) {
			console.error(`${t.id}: seed ${seed} threw: ${(e as Error).message.split('\n')[0]}`);
		}
	}
	return { found, near, best };
}

async function main(): Promise<void> {
	const mode = process.argv[2];
	const only = arg('--only');
	const targets = TARGETS.filter((t) => only === undefined || only.split(',').includes(t.id));
	mkdirSync(OUT, { recursive: true });
	if (!existsSync(join(OUTPUT, 'server', 'index.js')))
		throw new Error(`reseed: build the palaestra first (${OUTPUT})`);
	const runnable = (t: Target): boolean => {
		if (t.kind !== 'run' || !t.deploys || two_builds()) return true;
		console.log(`${t.id}: skipped, it deploys (pnpm sim:builds first)`);
		return false;
	};
	if (mode === 'fingerprint') {
		const sim = await load(resolve(arg('--src') ?? join(SIM, 'src')));
		for (const t of targets.filter(runnable)) {
			if (t.kind === 'gen') {
				const shape = t.shape(sim.gen, t.seed);
				writeFileSync(join(OUT, `${t.id}.json`), JSON.stringify({ seed: t.seed, shape }));
				console.log(
					`${t.id}: old gen ${t.seed} ${shape ? `has its shape: ${shape.join(' ')}` : 'LACKS its shape'}`
				);
				continue;
			}
			if (t.kind === 'case') {
				const holds = await t.case(sim, t.seed);
				writeFileSync(join(OUT, `${t.id}.json`), JSON.stringify({ seed: t.seed, holds }));
				console.log(`${t.id}: old seed ${t.seed} ${holds ? 'holds its case' : 'MISSES its case'}`);
				continue;
			}
			const { res, did } = await run_target(sim, t, t.seed);
			const plan = t.plan ?? { actions: res.actions, idle: res.idle };
			const lacks = (t.needs ?? []).filter((n) => !did.includes(n));
			const passes = t.passes(res, sim);
			writeFileSync(
				join(OUT, `${t.id}.json`),
				JSON.stringify({ seed: t.seed, passes, did, plan, lacks }, null, '\t')
			);
			console.log(
				`${t.id}: old seed ${t.seed}, ${did.length} things done${t.needs ? (lacks.length ? `, LACKS what its bug needs: ${lacks.join('; ')}` : ', all its bug needs') : ''}`
			);
		}
		return;
	}
	if (mode === 'chunk') {
		const sim = await load(join(SIM, 'src'));
		const [t] = targets;
		const c = await chunk(
			sim,
			t,
			Number(arg('--from')),
			Number(arg('--tries')),
			Number(arg('--want') ?? 1)
		);
		console.log(`\n${JSON.stringify(c)}`);
		process.exit(0);
	}
	if (mode === 'search') {
		const from = Number(arg('--from') ?? 1);
		const tries = Number(arg('--tries') ?? 400);
		const size = Number(arg('--chunk') ?? 20);
		for (const t of targets.filter(runnable)) {
			const want = t.kind === 'run' ? (t.count ?? 1) : 1;
			const found: number[] = [];
			let near: Chunk['near'] = null;
			let best: Chunk['best'] = null;
			for (let at = from; at < from + tries && found.length < want; at += size) {
				const child = spawnSync(
					process.execPath,
					[
						...process.execArgv,
						import.meta.filename,
						'chunk',
						'--only',
						t.id,
						'--from',
						String(at),
						'--tries',
						String(Math.min(size, from + tries - at)),
						'--want',
						String(want - found.length)
					],
					{
						cwd: SIM,
						encoding: 'utf8',
						maxBuffer: 1 << 28,
						env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=6144' }
					}
				);
				const last = child.stdout.trim().split('\n').at(-1) ?? '';
				if (!last.startsWith('{')) {
					console.error(
						`${t.id}: chunk from ${at} ended without a result (${child.status}): ${child.stderr.slice(-400)}`
					);
					continue;
				}
				const c = JSON.parse(last) as Chunk;
				found.push(...c.found);
				if (c.near && (near === null || c.near.missing.length < near.missing.length)) near = c.near;
				if (c.best && (best === null || c.best.missing.length < best.missing.length)) best = c.best;
				console.error(
					`${t.id}: tried to ${at + size - 1}, found ${found.join(' ') || 'none'}${near ? `, nearest ${near.seed} (${near.missing.length} of the old run's not done again)` : ''}${best ? `, closest ${best.seed} (${best.missing.length} of its needs not done)` : ''}`
				);
			}
			const line = {
				id: t.id,
				test: t.test,
				old: t.seed,
				new: found.length >= want ? found : want === 1 ? nearest(near) : null,
				...(t.kind === 'run' && !t.needs && t.plan === undefined ? { planned: true } : {}),
				...(found.length < want ? { found, near, best } : {})
			};
			writeFileSync(join(OUT, `${t.id}.found.json`), JSON.stringify(line, null, '\t'));
			console.log(JSON.stringify(line));
		}
		return;
	}
	throw new Error('reseed: fingerprint --src <dir> | search | chunk');
}

if (process.argv[1] === import.meta.filename) await main();
