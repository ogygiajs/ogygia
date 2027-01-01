// The SPA twin of the inline late boot (router-nav.ts apply_late_templates): a late chunk whose slot
// is not in the swapped page is dropped, and in dev it is said (#2972).
import { afterEach, expect, test, vi } from 'vitest';
import { apply_late_templates } from '../../src/runtime/router-nav.ts';
import { late_chunk, late_slot } from '../../src/server/late-wire.ts';

afterEach(() => vi.restoreAllMocks());

test('a late chunk whose slot is not in the swapped page is dropped and, in dev, said as late_slot_missing (#2972)', () => {
	const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
	const root = document.createElement('div');
	root.innerHTML =
		late_slot('here', '<p>waiting</p>') +
		late_chunk('here', '<p id="came">came</p>') +
		late_chunk('gone', '<p>late</p>');
	apply_late_templates(root);
	expect([
		root.querySelector('og-late-slot #came') !== null,
		root.querySelectorAll('template').length,
		warn.mock.calls.map((c) => String(c[0]))
	]).toEqual([true, 0, ['[ogygia] https://ogygiajs.dev/e/late_slot_missing?slot=gone']]);
});
