// A watched region that draws only text loads its measure; when that file fails to download, the
// region stays undecided, nothing is left unhandled, and the next scroll or resize asks for the file again.
//
// Its own file: the dropped download is the import seam, mocked for every test in the file.
import { afterEach, expect, it, vi } from 'vitest';

const net = vi.hoisted(() => ({ fail: 0, asked: 0 }));
vi.mock('../../src/runtime/import-again.ts', () => ({
	import_again: (load: () => Promise<unknown>) => () => {
		net.asked++;
		return net.fail-- > 0 ? Promise.reject(new TypeError('dropped')) : load();
	}
}));

const { watch_viewport, reset_viewport } = await import('../../src/runtime/viewport.ts');

let root: HTMLElement | null = null;
afterEach(() => {
	root?.remove();
	root = null;
	reset_viewport();
});

it('a text-only region whose measure fails to download stays undecided, and the next scroll asks again, with nothing else watching (#2470 review 2)', async () => {
	net.fail = 1;
	root = document.createElement('div');
	root.innerHTML = `<div style="height: ${innerHeight * 3}px"></div><ogygia-region style="display:contents">hello</ogygia-region>`;
	document.body.prepend(root);
	const el = root.querySelector('ogygia-region')!;
	const heard = vi.fn();
	watch_viewport(el, '0px', heard);
	await expect.poll(() => net.asked, { timeout: 2_000 }).toBe(1);
	await new Promise((r) => setTimeout(r, 50));
	expect(heard, 'undecided while its measure is missing').not.toHaveBeenCalled();
	dispatchEvent(new Event('scroll'));
	await expect.poll(() => net.asked, { timeout: 2_000 }).toBe(2);
	await expect.poll(() => heard.mock.calls, { timeout: 2_000 }).toEqual([[false]]);
});
