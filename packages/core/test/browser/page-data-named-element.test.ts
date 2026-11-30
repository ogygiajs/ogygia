// A page element is a property of the window too (its `id`, or the `name` of a form, img, embed or
// object): read as a page datum, it would be taken for the data another bundle shares there.
import { afterEach, expect, test } from 'vitest';
import { page_data, restore_log } from '../../src/page-globals.ts';

const g = globalThis as Record<string, unknown>;
const had = g.__og_restore_log;
afterEach(() => {
	document.body.innerHTML = '';
	g.__og_restore_log = had;
});

test('the restorer’s log, read by the devtools, the beacon and the report, is empty while only a page element (a form with controls too) is named __og_restore_log', () => {
	delete g.__og_restore_log;
	document.body.innerHTML =
		'<div id="__og_restore_log"></div><form name="__og_restore_log"><input name="x"></form>';
	expect(g.__og_restore_log).toBeTruthy();
	expect(page_data('__og_restore_log', Array.isArray)).toBeUndefined();
	expect(restore_log()).toEqual([]);
});

test('a datum set on the window wins over a page element of its name, in every engine', () => {
	delete g.__og_restore_log;
	document.body.innerHTML = '<div id="__og_restore_log"></div>';
	const log = [{ kind: 'late' as const, host: 'demo-card', t: 1 }];
	g.__og_restore_log = log;
	expect(page_data('__og_restore_log', Array.isArray)).toBe(log);
	expect(restore_log()).toBe(log);
});
