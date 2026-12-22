import { expect, test } from 'vitest';
import { checkCatalogs, testRequest } from '@ogygia/flags/testing';
import { flags, hero, newNav, promo } from './flags';

test('every declared flag agrees with what each catalog adapter lists', async () => {
	expect(await checkCatalogs(flags)).toEqual([]);
});

test('the catalog lists every member the app declares', async () => {
	const names = (await flags.catalog()).map((f) => f.name).sort();
	expect(names).toEqual(['hero', 'new-nav', 'promo']);
});

test('one visitor reads the same hero on every request', async () => {
	const first = testRequest(flags, { browser: 'visitor-0001' });
	const again = testRequest(flags, { browser: 'visitor-0001' });
	const a = (await flags.read(first.event, { hero })).hero;
	expect((await flags.read(again.event, { hero })).hero).toBe(a);
	expect(first.varies().get('flag@shop:hero')).toBe(a);
});

test('a forced arm wins, and the page varies on what it read', async () => {
	const t = testRequest(flags, {
		browser: 'visitor-0002',
		qa: { set: [hero.force('bold'), newNav.force('off')] }
	});
	expect(await flags.read(t.event, { hero, newNav })).toEqual({ hero: 'bold', newNav: false });
	expect(t.decisions().map((d) => d.by)).toEqual(['override', 'override']);
});

test('the promo switch is off unless forced', async () => {
	const t = testRequest(flags, { browser: 'visitor-0003' });
	expect((await flags.read(t.event, { promo })).promo).toBe(false);
});
