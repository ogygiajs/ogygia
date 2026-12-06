// An island's repair parses its server markup, so a `<noscript>` in it waits for the noscript
// scan as every other runtime parse does (#2523).
import { afterEach, expect, inject, test, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { from_b64 } from './b64.ts';
import { bootDev } from '../../src/runtime/full.ts';

const NOSCRIPT = '<noscript><style>b{--n:1}</style></noscript>';

afterEach(() => {
	vi.restoreAllMocks();
	document.body.innerHTML = '';
});

test('an island whose server markup holds a <noscript>, changed before it wakes, is put back with the noscript read as text, as a full load does', async () => {
	await Promise.all([
		import('/test/browser/fixtures/Counter.svelte'),
		import('../../src/runtime/hydrate-core.ts')
	]);
	const out: string[] = [];
	const note = (...args: unknown[]) => void out.push(args.map(String).join(' '));
	vi.spyOn(console, 'warn').mockImplementation(note);
	vi.spyOn(console, 'error').mockImplementation(note);
	document.body.innerHTML = from_b64(inject('counter_ssr_b64')).replace(
		'wake="load"',
		'wake="interaction"'
	);
	const region = document.querySelector('ogygia-region')!;
	region.insertAdjacentHTML('beforeend', NOSCRIPT);
	expect(
		region.querySelector('noscript')!.firstElementChild,
		'the page reads it as text'
	).toBeNull();
	bootDev();
	region.querySelector('[data-testid="count"]')!.textContent = 'changed';
	await userEvent.click(region.querySelector('span')!);
	await expect.poll(() => region.hasAttribute('data-hydrated'), { timeout: 10_000 }).toBe(true);
	expect(out.filter((s) => s.includes('noscript_scan_unloaded'))).toEqual([]);
	expect(region.querySelector('noscript')!.firstElementChild).toBeNull();
	expect(region.querySelector('noscript')!.textContent).toBe('<style>b{--n:1}</style>');
});
