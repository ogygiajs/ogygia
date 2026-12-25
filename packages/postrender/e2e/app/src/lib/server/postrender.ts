// The page store, and the CDN in front of it. Every value comes from the environment: the e2e
// suite (../../../playwright.config.ts) gives the emulated zone's, as a deploy gives a real one's.
import { env } from '$env/dynamic/private';
import { memory, mtls, postrender } from '@ogygia/postrender';
import { cloudflare } from '@ogygia/postrender/cloudflare';

export const store = postrender({
	name: 'e2e',
	// One process: its memory is every copy origin keeps, and there is no other process to tell of
	// an evict, so its bus says nothing.
	backend: memory({ maxBytes: 16 << 20 }),
	bus: { publish: async () => {}, subscribe() {} },
	// `x-ogygia-postrender` on every answer, so the suite reads what origin decided
	header: true,
	edges: [
		cloudflare({
			zoneId: env.CF_ZONE_ID ?? '',
			apiToken: env.CF_API_TOKEN ?? '',
			site: env.ORIGIN ?? '',
			origin: env.ORIGIN_HOST ?? ''
		})
	],
	// the certificate the zone presents to origin (Authenticated Origin Pulls): a public fingerprint
	edgeOrigin: mtls({ pins: [env.EDGE_CERT_SHA256 ?? ''], via: 'socket' })
});
