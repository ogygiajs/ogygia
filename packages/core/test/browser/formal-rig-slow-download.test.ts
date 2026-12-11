import { afterAll, beforeAll, expect, test } from 'vitest';
import { commands } from 'vitest/browser';
import { NAME, SETTLE_MS, rig_setup, rig_teardown, walks, type Plan } from './formal-rig.ts';

declare module 'vitest/browser' {
	interface BrowserCommands {
		hold_downloads(path: string): Promise<void>;
		keep_downloads(path: string): Promise<void>;
	}
}

beforeAll(rig_setup);
afterAll(rig_teardown);

const PROBE = '/fixtures/RigProbe.svelte';

test('a walk whose island code downloads slower than a step may take to settle still takes the design’s steps (#2798)', async () => {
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
}, 60_000);
