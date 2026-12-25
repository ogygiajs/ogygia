// The EdgeWorker held to the contract every edge half keeps, on the emulated Akamai property, against
// a stand-in origin that grants through the Akamai origin half (`pnpm test`).
import { akamai } from '@ogygia/postrender/akamai';
import { edgeConformance } from '@ogygia/postrender/testing';
import * as edge from './main.ts';

edgeConformance({
	target: akamai({
		purge: { host: 'akab.example.com', clientToken: 'c', clientSecret: 's', accessToken: 'a' },
		tier: 'dynamic',
		site: 'https://localhost',
		maxFillMs: 120_000
	}),
	edge,
	profile: 'akamai',
	endpoint: '/__ogygia__'
});
