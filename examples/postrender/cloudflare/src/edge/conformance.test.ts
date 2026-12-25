// The Worker held to the contract every edge half keeps, on the emulated Cloudflare zone, against a
// stand-in origin that grants through the Cloudflare origin half (`pnpm test`).
import { cloudflare } from '@ogygia/postrender/cloudflare';
import { edgeConformance } from '@ogygia/postrender/testing';
import worker from './worker.ts';

edgeConformance({
	target: cloudflare({
		zoneId: 'zone',
		apiToken: 'token',
		site: 'https://localhost',
		origin: 'localhost'
	}),
	edge: worker,
	profile: 'cloudflare'
});
