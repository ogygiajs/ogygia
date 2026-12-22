/**
 * The store's flags: Acme decides the checkout button and the kill switch; its profiles fill the
 * `plan` trait a local flag targets.
 */
import * as v from 'valibot';
import { env } from '$env/dynamic/private';
import { defineFlags } from '@ogygia/flags';
import { acmeFlags } from './acme/adapter';
import { vendor } from './acme/vendor';

export const flags = defineFlags({
	id: 'store',
	traits: { plan: v.picklist(['free', 'pro']) },
	adapters: [
		acmeFlags({
			url: 'https://flags.acme.example',
			// (the stand-in vendor takes any key)
			key: env.ACME_KEY ?? 'stand-in-key',
			handles: ['checkout-cta', 'maintenance'],
			fetch: vendor.fetch
		})
	]
});

/** Acme decides it; if Acme cannot answer in time, the split here does. */
export const checkoutCta = flags.flag('checkout-cta', { buy: 50, order: 50 });

/** The kill switch, flipped in Acme's console. */
export const maintenance = flags.flag('maintenance');

/** Decided here, from the `plan` trait Acme's profile fills. */
export const proBadge = flags.flag('pro-badge', (c) =>
	c.traits.plan === 'pro' ? true : undefined
);
