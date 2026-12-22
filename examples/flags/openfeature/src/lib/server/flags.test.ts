import { expect, test } from 'vitest';
import { checkCatalogs, testRequest } from '@ogygia/flags/testing';
import { flags, bannerCopy, checkoutV2, maintenance, search } from './flags';

test('every declared flag agrees with what each catalog adapter lists', async () => {
	expect(await checkCatalogs(flags)).toEqual([]);
});

test('the provider answers the flags it has, and the code the one it does not', async () => {
	const t = testRequest(flags, { browser: 'visitor-0001' });
	expect(await flags.read(t.event, { maintenance, bannerCopy, checkoutV2 })).toEqual({
		maintenance: false,
		bannerCopy: 'long',
		checkoutV2: false
	});
	expect(t.decisions().map((d) => [d.name, d.by, d.adapter])).toEqual([
		['maintenance', 'adapter', 'openfeature'],
		['banner-copy', 'adapter', 'openfeature'],
		['checkout-v2', 'rollout', undefined]
	]);
});

test('the OFREP service targets on the browser id', async () => {
	const t = testRequest(flags, { browser: 'visitor-fast-0001' });
	expect((await flags.read(t.event, { search })).search).toBe('fast');
	expect(t.decisions()[0]).toMatchObject({ by: 'adapter', adapter: 'ofrep' });
});
