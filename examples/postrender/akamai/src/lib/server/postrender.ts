// The page store, and the CDN in front of it. Every value comes from the environment, as a deploy
// gives them; `pnpm e2e` gives the emulated CDN's (playwright.config.ts). `ORIGIN` is the public
// site (adapter-node's own).
import { env } from '$env/dynamic/private';
import { memory, mtls, postrender } from '@ogygia/postrender';
import { akamai } from '@ogygia/postrender/akamai';

export const store = postrender({
	name: 'blog',
	// One process: its memory is every copy origin keeps, and no other process needs telling of an
	// evict. A deploy of several processes gives a shared backend, or a bus (`valkeyBus`).
	backend: memory({ maxBytes: 16 << 20 }),
	bus: { publish: async () => {}, subscribe() {} },
	edges: [
		akamai({
			// Fast Purge's EdgeGrid credentials
			purge: {
				host: env.AKAMAI_HOST ?? '',
				clientToken: env.AKAMAI_CLIENT_TOKEN ?? '',
				clientSecret: env.AKAMAI_CLIENT_SECRET ?? '',
				accessToken: env.AKAMAI_ACCESS_TOKEN ?? ''
			},
			tier: 'dynamic',
			site: env.ORIGIN ?? '',
			// the property's origin timeout times its retries
			maxFillMs: 120_000
		})
	],
	// the SHA-256 of the client certificate the CDN presents to origin: a public value, not a secret
	edgeOrigin: mtls({ pins: [env.EDGE_CERT_SHA256 ?? ''], via: 'socket' })
});
