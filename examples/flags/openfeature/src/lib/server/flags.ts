/**
 * The site's flags over OpenFeature. `openfeature()` asks the app's OpenFeature client for the flags
 * it `handles`; `ofrep()` asks an OFREP service for the `ops/` ones. Each static `handles` keeps
 * every other flag decided here, from its own declaration.
 */
import { OpenFeature } from '@openfeature/server-sdk';
import { defineFlags } from '@ogygia/flags';
import { openfeature, type OpenFeatureClientLike } from '@ogygia/flags/openfeature';
import { ofrep } from '@ogygia/flags/ofrep';
import { provider } from './provider';
import { ofrepService } from './ofrep-service';

await OpenFeature.setProviderAndWait(provider);

// (a cast: the SDK's `Client` passes its event handlers a wider details type than
// `OpenFeatureClientLike` names, so it does not fit it as written)
const client = OpenFeature.getClient() as unknown as OpenFeatureClientLike;

export const flags = defineFlags({
	id: 'site',
	adapters: [
		openfeature(client, {
			handles: ['maintenance', 'banner-copy', 'checkout-v2'],
			timeout: 150,
			// the provider's configuration-changed event names the flags that changed
			changes: true
		}),
		ofrep({
			url: 'https://flags.example.com',
			handles: { prefix: 'ops/' },
			timeout: 150,
			fetch: ofrepService.fetch
		})
	]
});

/** The kill switch: the provider decides it. */
export const maintenance = flags.flag('maintenance');

/** The provider decides it; its split here answers only if the provider cannot. */
export const bannerCopy = flags.flag('banner-copy', { short: 50, long: 50 });

/** The provider does not have it, so its rollout here decides: nobody yet. */
export const checkoutV2 = flags.flag('checkout-v2', 0);

/** `ops/search`: the OFREP service decides it, by the visitor's browser id. */
export const search = flags.namespace('ops').flag('search', { classic: 50, fast: 50 });
