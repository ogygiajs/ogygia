import { afterAll, afterEach, beforeAll, expect } from 'vitest';
import { commands } from 'vitest/browser';
import { it_with_network_routes } from './_browsers.ts';
import { NAME, SETTLE_MS, rig_setup, rig_teardown, walks, type Plan } from './formal-rig.ts';

declare module 'vitest/browser' {
	interface BrowserCommands {
		hold_downloads(path: string): Promise<void>;
		keep_downloads(path: string): Promise<void>;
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

it_with_network_routes(
	'a walk whose island code reaches the rig’s server later than a step may take to settle still takes the design’s steps (#2776)',
	async () => {
		const plan: Plan = await commands.formal_rig(NAME);
		const lands = plan.walks.find((path) =>
			path.some((s) => (plan.states[s]!.call as { kind: string }).kind === 'module')
		);
		expect(lands, 'a walk whose island code lands').toBeDefined();
		const first = plan.states[lands![0]!]!;
		const names = Object.keys(first.dom as Record<string, unknown>);
		const visits = ((first.ends as Record<string, unknown[]>)[names[0]!] ?? []).length;
		// each lifetime's entry (`/@formal-rig/<page>-w<walk>-<region>-<lifetime>.js`) held before the
		// rig's server sees it, as a busy runner's server is slow to take the request in
		const entries = names.flatMap((r) =>
			Array.from({ length: visits }, (_, v) => `-${r}-${v + 1}.js`)
		);
		for (const entry of entries) await commands.hold_downloads(entry);
		const let_go = () => Promise.all(entries.map((entry) => commands.keep_downloads(entry)));
		const sent = setTimeout(() => void let_go(), SETTLE_MS + 1000);
		try {
			expect(await walks({ ...plan, walks: [lands!] }, true)).toEqual([]);
		} finally {
			clearTimeout(sent);
			await let_go();
		}
	},
	600_000
);
