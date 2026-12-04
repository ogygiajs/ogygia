// A watched region that draws only text loads its measure; a page that ends while it loads builds
// nothing on the closed tracker, and no watcher hears of it.
import { afterEach, expect, it, vi } from 'vitest';
import { watch_viewport, reset_viewport } from '../../src/runtime/viewport.ts';

const gate = vi.hoisted(() => {
	let open = () => {};
	const opened = new Promise<void>((r) => (open = r));
	return { asked: 0, opened, open: () => open() };
});

vi.mock('../../src/runtime/drawn-watch.ts', async (original) => {
	gate.asked++;
	await gate.opened;
	return original();
});

let root: HTMLElement | null = null;
afterEach(() => {
	root?.remove();
	root = null;
	reset_viewport();
});

it('a page that ends while a text-only region’s measure loads tells no watcher anything (#2470 review 1)', async () => {
	root = document.createElement('div');
	root.innerHTML = `<div style="height: ${innerHeight * 3}px"></div><ogygia-region style="display:contents">hello</ogygia-region>`;
	document.body.prepend(root);
	const heard = vi.fn();
	const unhandled: unknown[] = [];
	const note = (e: PromiseRejectionEvent) => unhandled.push(e.reason);
	addEventListener('unhandledrejection', note);
	watch_viewport(root.querySelector('ogygia-region')!, '0px', heard);
	await expect.poll(() => gate.asked, { timeout: 2_000 }).toBe(1);
	reset_viewport();
	gate.open();
	await new Promise((r) => setTimeout(r, 100));
	removeEventListener('unhandledrejection', note);
	expect(heard).not.toHaveBeenCalled();
	expect(unhandled).toEqual([]);
});
