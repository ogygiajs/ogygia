// A `once` listener the browser lets go when it fires is no longer counted as listening: the scroll
// hold's listeners on a Back visit (router-nav.ts `hold_scroll`) are `once`, and a click that ends
// the hold fires its `pointerdown`, which no code then removes (#2478). Needs the palaestra build.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { World } from '../src/world.ts';

const OUTPUT = fileURLToPath(
	new URL('../../../apps/palaestra/.svelte-kit/output', import.meta.url)
);
const built = existsSync(`${OUTPUT}/server/index.js`);

describe.skipIf(!built)('a tab counting the listeners of its document', () => {
	it('stops counting a once listener the moment it fires, on the window and the document, in either phase', async () => {
		const world = await World.make({ seed: 1, builds: [{ id: 'v1', output: OUTPUT }] });
		try {
			const tab = world.tab(world.visitor('v'));
			await world.go(tab, 'goto', '/static');
			await world.quiesce();
			const window = tab.page.mainFrame.window as unknown as Window & typeof globalThis;
			const was = tab.listening();
			const fired: string[] = [];
			window.addEventListener('pointerdown', () => fired.push('window capture'), {
				capture: true,
				once: true
			});
			window.document.addEventListener('keydown', () => fired.push('document bubble'), {
				once: true
			});
			const added = tab.listening().filter((l) => !was.includes(l));
			expect(added).toHaveLength(2);
			window.dispatchEvent(new window.Event('pointerdown'));
			window.document.dispatchEvent(new window.Event('keydown'));
			expect(fired).toEqual(['window capture', 'document bubble']);
			expect(tab.listening().filter((l) => added.includes(l))).toEqual([]);
		} finally {
			await world.end();
		}
	}, 60_000);
});
