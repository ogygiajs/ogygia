// The page store, and the CDN in front of it. Every value comes from the environment, as a deploy
// gives them; `pnpm e2e` gives the emulated CDN's (playwright.config.ts). `ORIGIN` is the public
// site (adapter-node's own).
import { env } from '$env/dynamic/private';
import { memory, mtls, postrender } from '@ogygia/postrender';
import { cloudflare } from '@ogygia/postrender/cloudflare';

export const store = postrender({
	name: 'blog',
	// One process: its memory is every copy origin keeps, and no other process needs telling of an
	// evict. A deploy of several processes gives a shared backend, or a bus (`valkeyBus`).
	backend: memory({ maxBytes: 16 << 20 }),
	bus: { publish: async () => {}, subscribe() {} },
	edges: [
		cloudflare({
			zoneId: env.CF_ZONE_ID ?? '',
			apiToken: env.CF_API_TOKEN ?? '',
			site: env.ORIGIN ?? '',
			// the proxied hostname the Worker fetches, with zone-level Authenticated Origin Pulls
			origin: env.ORIGIN_HOST ?? ''
		})
	],
	// the SHA-256 of the client certificate the CDN presents to origin: a public value, not a secret
	edgeOrigin: mtls({ pins: [env.EDGE_CERT_SHA256 ?? ''], via: 'socket' })
});
