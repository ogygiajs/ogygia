import { expect, test } from 'vitest';
import { defineFlags, type Query } from '@ogygia/flags';
import { adapterContract, checkCatalogs } from '@ogygia/flags/testing';
import { acmeFlags, type AcmeOptions } from './adapter';
import { acmeVendor } from './vendor';
import { flags } from '../flags';

const vendor = acmeVendor();
vendor.setProfile('v1', 'pro');

const query = (name: string, variants: string[]): Query => ({
	name,
	kind: 'variant',
	variants,
	revision: 0,
	sticky: true,
	holdout: false,
	identity: 'browser'
});

// the adapter as the app makes it, with Acme's API as its `fetch`
const made = (fetch: AcmeOptions['fetch']) =>
	acmeFlags({
		url: 'https://flags.acme.example',
		key: 'test-key',
		handles: ['checkout-cta', 'maintenance'],
		fetch
	});
const acme = made(vendor.fetch);

// the contract every adapter keeps, for each capability it has
adapterContract(acme, {
	queries: [query('checkout-cta', ['buy', 'order']), query('maintenance', ['off', 'on'])],
	expect: {
		'checkout-cta': { variant: 'buy', reason: 'rule', vendorId: 'acme:checkout-cta' },
		maintenance: { variant: 'off', reason: 'rule', vendorId: 'acme:maintenance' }
	},
	sink: (req) => new Response(null, { status: req.headers.has('idempotency-key') ? 202 : 400 }),
	// (the kit's `track` test makes it again with a `fetch` its sink answers)
	withFetch: made
});

test('a held-out query is left to the floor', async () => {
	const held = { ...query('checkout-cta', ['buy', 'order']), holdout: true };
	const run = acme.decide!.run as (q: readonly Query[], c: unknown, io: unknown) => unknown;
	expect(await run([held], { identity: { key: { browser: 'v1' } } }, {})).toEqual({});
});

test("the app's flags agree with Acme's catalog", async () => {
	expect(await checkCatalogs(flags)).toEqual([]);
});

test('a flag declared in code that Acme does not have is a drift', async () => {
	const drifted = defineFlags({
		id: 'drift',
		adapters: [
			acmeFlags({
				url: 'https://flags.acme.example',
				key: 'k',
				handles: ['checkout-cta', 'wishlist'],
				fetch: vendor.fetch
			})
		]
	});
	drifted.flag('checkout-cta', { buy: 50, order: 50, later: 0 });
	drifted.flag('wishlist');
	expect(await checkCatalogs(drifted)).toEqual([
		expect.objectContaining({ flag: 'checkout-cta', kind: 'never-answered', adapter: 'acme' }),
		expect.objectContaining({ flag: 'wishlist', kind: 'missing-at-vendor', adapter: 'acme' })
	]);
});
