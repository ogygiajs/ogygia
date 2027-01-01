// The app's browser suite: built, then run behind its CloudFront edge half on the emulated CDN
// (scripts/edge-local.ts). `pnpm turbo run e2e --filter=postrender-example-cloudfront`.
import { fileURLToPath } from 'node:url';
import { TEST_EDGE_CERT } from '@ogygia/postrender/testing';
import { suite } from '@ogygia/tooling/e2e/config.ts';

const BUILD = fileURLToPath(import.meta.resolve('@ogygia/tooling/e2e/build.ts'));

export default suite({
	port: 3163,
	serve: fileURLToPath(new URL('.', import.meta.url)),
	command: `node ${BUILD} && node scripts/edge-local.ts`,
	// what a deploy would set: the emulated CDN takes any account values, and its certificate is
	// the test one
	env: {
		CF_DISTRIBUTION_ID: 'E2EXAMPLE',
		AWS_ACCESS_KEY_ID: 'example',
		AWS_SECRET_ACCESS_KEY: 'example',
		KVS_ARN: 'arn:aws:cloudfront::123456789012:key-value-store/blog',
		EDGE_CERT_SHA256: TEST_EDGE_CERT.pin
	}
});
