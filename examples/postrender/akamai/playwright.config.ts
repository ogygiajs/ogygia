// The app's browser suite: built, then run behind its Akamai edge half on the emulated CDN
// (scripts/edge-local.ts). `pnpm turbo run e2e --filter=postrender-example-akamai`.
import { fileURLToPath } from 'node:url';
import { TEST_EDGE_CERT } from '@ogygia/postrender/testing';
import { suite } from '@ogygia/tooling/e2e/config.ts';

const BUILD = fileURLToPath(import.meta.resolve('@ogygia/tooling/e2e/build.ts'));

export default suite({
	port: 3162,
	serve: fileURLToPath(new URL('.', import.meta.url)),
	command: `node ${BUILD} && node scripts/edge-local.ts`,
	// what a deploy would set: the emulated CDN takes any account values, and its certificate is
	// the test one
	env: {
		AKAMAI_HOST: 'akab-example.purge.akamaiapis.net',
		AKAMAI_CLIENT_TOKEN: 'example',
		AKAMAI_CLIENT_SECRET: 'example',
		AKAMAI_ACCESS_TOKEN: 'example',
		EDGE_CERT_SHA256: TEST_EDGE_CERT.pin
	}
});
