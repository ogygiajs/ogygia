import { afterAll, afterEach, beforeAll, expect } from 'vitest';
import { commands } from 'vitest/browser';
import { it_with_network_routes } from './_browsers.ts';
import { NAME, SETTLE_MS, rig_setup, rig_teardown, walks, type Plan } from './formal-rig.ts';

declare module 'vitest/browser' {
	interface BrowserCommands {
		hold_downloads(path: string): Promise<void>;
		keep_downloads(path: string): Promise<void>;
		held_downloads(path: string): Promise<number>;
	}
}

const PROBE = '/fixtures/RigProbe.svelte';

beforeAll(rig_setup);
afterAll(rig_teardown);
afterEach(() => commands.keep_downloads(PROBE));

it_with_network_routes(
	'a walk whose island code downloads slower than a step may take to settle still takes the design’s steps (#2798)',
	async () => {
		const plan: Plan = await commands.formal_rig(NAME);
		const lands = plan.walks.find((path) =>
			path.some((s) => (plan.states[s]!.call as { kind: string }).kind === 'module')
		);
		expect(lands, 'a walk whose island code lands').toBeDefined();
		await commands.hold_downloads(PROBE);
		const sent = setTimeout(() => void commands.keep_downloads(PROBE), SETTLE_MS + 1000);
		try {
			expect(await walks({ ...plan, walks: [lands!] }, true)).toEqual([]);
		} finally {
			clearTimeout(sent);
			await commands.keep_downloads(PROBE);
		}
	},
	600_000
);

type Call = { kind: string; n: number };

/** Walks `path` with each lifetime's entry (`/@formal-rig/<page>-w<walk>-<region>-<lifetime>.js`)
 *  held before the rig's server sees it, as a busy runner's server is slow to take the request in:
 *  every one is let go {@link SETTLE_MS} and a second after the first is held. */
async function walk_held(plan: Plan, path: number[]): Promise<string[]> {
	const first = plan.states[path[0]!]!;
	const names = Object.keys(first.dom as Record<string, unknown>);
	const visits = ((first.ends as Record<string, unknown[]>)[names[0]!] ?? []).length;
	const entries = names.flatMap((r) =>
		Array.from({ length: visits }, (_, v) => `-${r}-${v + 1}.js`)
	);
	for (const entry of entries) await commands.hold_downloads(entry);
	const let_go = () => Promise.all(entries.map((entry) => commands.keep_downloads(entry)));
	const walked = walks({ ...plan, walks: [path] }, true);
	const over = walked.then(() => true as const);
	let sent: ReturnType<typeof setTimeout> | undefined;
	try {
		for (;;) {
			const held = await Promise.all(entries.map((entry) => commands.held_downloads(entry)));
			if (held.some((n) => n > 0)) {
				sent = setTimeout(() => void let_go(), SETTLE_MS + 1000);
				break;
			}
			const next = new Promise<false>((r) => setTimeout(() => r(false), 20));
			if (await Promise.race([over, next])) break;
		}
		return await walked;
	} finally {
		clearTimeout(sent);
		await let_go();
	}
}

it_with_network_routes(
	'a walk whose island code reaches the rig’s server later than a step may take to settle still takes the design’s steps (#2776)',
	async () => {
		const plan: Plan = await commands.formal_rig(NAME);
		const lands = plan.walks.find((path) =>
			path.some((s) => (plan.states[s]!.call as Call).kind === 'module')
		);
		expect(lands, 'a walk whose island code lands').toBeDefined();
		expect(await walk_held(plan, lands!)).toEqual([]);
	},
	600_000
);

it_with_network_routes(
	'a walk whose island code lands after its lifetime ended, and reaches the rig’s server later than a step may take to settle, still takes the design’s steps (#2776)',
	async () => {
		const plan: Plan = await commands.formal_rig(NAME);
		// its first landing a late one, with no place of the downloads line held then but a late
		// load's own (a download keeps its place until it lands)
		const late = plan.walks.find((path) => {
			const k = path.findIndex((s) => (plan.states[s]!.call as Call).kind === 'module');
			if (k < 0 || (plan.states[path[k]!]!.call as Call).n !== 0) return false;
			const before = plan.states[path[k - 1]!]!;
			const places = before.places as Record<string, number[]>;
			const late_loads = before.late as Record<string, number[]>;
			return Object.entries(places).every(([r, held]) =>
				held.every((v) => late_loads[r]!.includes(v))
			);
		});
		expect(late, 'a walk whose island code lands late').toBeDefined();
		expect(await walk_held(plan, late!)).toEqual([]);
	},
	600_000
);
