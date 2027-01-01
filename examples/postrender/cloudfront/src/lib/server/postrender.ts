// The page store, and the CDN in front of it. Every value comes from the environment, as a deploy
// gives them; `pnpm e2e` gives the emulated CDN's (playwright.config.ts). `ORIGIN` is the public
// site (adapter-node's own).
import { env } from '$env/dynamic/private';
import { memory, mtls, postrender } from '@ogygia/postrender';
import { cloudfront } from '@ogygia/postrender/cloudfront';

// One process: its memory is every process's, so it is shared and its compares are atomic. It
// holds the pages and the KeyValueStore publisher's lease. A deploy of several processes gives a
// shared backend here (`valkey(client)`).
const local = memory({ maxBytes: 16 << 20 });
const backend = { ...local, caps: { ...local.caps, shared: true, atomicCompare: true } };

export const store = postrender({
	name: 'blog',
	backend,
	edges: [
		cloudfront({
			distributionId: env.CF_DISTRIBUTION_ID ?? '',
			credentials: {
				accessKeyId: env.AWS_ACCESS_KEY_ID ?? '',
				secretAccessKey: env.AWS_SECRET_ACCESS_KEY ?? ''
			},
			behaviors: ['*'],
			// the header the distribution's tag configuration reads
			tagHeader: 'x-og-cache-tag',
			kvsArn: env.KVS_ARN ?? '',
			lease: backend
		})
	],
	// the SHA-256 of the client certificate the CDN presents to origin: a public value, not a secret
	edgeOrigin: mtls({ pins: [env.EDGE_CERT_SHA256 ?? ''], via: 'socket' })
});
