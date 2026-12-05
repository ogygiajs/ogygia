// A `once` listener that has fired is gone from its target, as the DOM removes it: the leak oracle
// counts it no more. Needs the palaestra build.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { World } from '../src/world.ts';

const OUTPUT = fileURLToPath(
	new URL('../../../apps/palaestra/.svelte-kit/output', import.meta.url)
);
const built = existsSync(`${OUTPUT}/server/index.js`);

describe.skipIf(!built)('a once listener', () => {
	it('is counted while it may still fire, and no more once it fired (a Back visit’s scroll hold ends on the first pointerdown: its fired listener stayed counted, and the leak oracle saw listeners grow on every Back to one document, seeds 1000054936, 1000054714, 1000054596, 1000054168, 1000053547)', async () => {
		const world = await World.make({ seed: 1, builds: [{ id: 'v1', output: OUTPUT }] });
		try {
			const tab = world.tab(world.visitor('v'));
			await world.go(tab, 'goto', '/');
			await world.quiesce();
			const w = tab.page.mainFrame.window as unknown as Window & typeof globalThis;
			const before = tab.listening().length;
			let heard = 0;
			const fired = function sim_once_fired() {
				heard++;
			};
			const waiting = function sim_once_waiting() {};
			w.addEventListener('x-pressed', fired, { capture: true, once: true });
			w.addEventListener('x-waited', waiting, { once: true });
			expect(tab.listening().length, 'both may still fire').toBe(before + 2);
			w.dispatchEvent(new w.Event('x-pressed'));
			w.dispatchEvent(new w.Event('x-pressed'));
			expect(heard, 'it fired once').toBe(1);
			expect(tab.listening().length, 'the fired one is gone').toBe(before + 1);
			w.removeEventListener('x-waited', waiting);
			expect(tab.listening().length).toBe(before);
		} finally {
			await world.end();
		}
	});
});
