// An empty region waiting on a visible wake gets an inline box so the watch can see it; once its wake
// fails (its island's hydrate throws, or its hole runs out of tries) that wait is over, so the failed
// mark ends the box and the region is display:contents again, still without data-hydrated (#2735).
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import { observe } from '@ogygia/machine';
import { bootDev } from '../../src/runtime/full.ts';
import { _reset } from '../../src/runtime/frame-store.ts';
import { EMPTY_REGION_STYLE_TAG } from '../../src/empty-region-style.ts';

beforeAll(() => document.head.insertAdjacentHTML('beforeend', EMPTY_REGION_STYLE_TAG));

const ep = (id: string) => `/__ogygia__?id=${id}&props=W3t9XQ&exp=9999999999&sig=stub`;
const real_fetch = window.fetch;

afterEach(() => {
	window.fetch = real_fetch;
	vi.restoreAllMocks();
	document.body.innerHTML = '';
	_reset();
});

test('an empty region waiting on a visible wake whose hydrate throws stops taking an inline box, without ever being marked hydrated (#2735)', async () => {
	const errors: string[] = [];
	vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
		errors.push(args.map(String).join(' '));
	});
	document.body.innerHTML =
		'<ogygia-region style="display:contents" wake="visible" entry="/test/browser/fixtures/ThrowsOnMount.svelte"></ogygia-region>';
	const el = document.querySelector<HTMLElement>('ogygia-region')!;
	bootDev();
	await expect
		.poll(() => errors.some((e) => e.includes('island_hydrate_failed')), { timeout: 5_000 })
		.toBe(true);
	expect(getComputedStyle(el).display).toBe('contents');
	expect(el.hasAttribute('data-hydrated')).toBe(false);
});

test('an empty deferred region fetched when visible that runs out of tries stops taking an inline box, without ever being marked hydrated (#2735)', async () => {
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	window.fetch = async () =>
		new Response('', { status: 403, headers: { 'x-ogygia-deny': 'bad-mac' } });
	document.body.innerHTML = `<ogygia-region style="display:contents" render="defer" when="visible" endpoint="${ep('fail00000001')}"></ogygia-region>`;
	const el = document.querySelector<HTMLElement>('ogygia-region')!;
	const moves: string[] = [];
	const off = observe((name, _from, to) => {
		if (name === 'hole' && to) moves.push(to.kind);
	});
	try {
		bootDev();
		await expect.poll(() => moves.at(-1), { timeout: 5_000 }).toBe('failed');
		expect(getComputedStyle(el).display).toBe('contents');
		expect(el.hasAttribute('data-hydrated')).toBe(false);
	} finally {
		off();
	}
});
