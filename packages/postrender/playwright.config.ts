// @ogygia/postrender's e2e suite: its fixture app (e2e/app) built, then run behind its real
// Cloudflare edge half on the emulated zone (`emulate()`, e2e/app/scripts/edge-local.ts), driven in
// a browser. `pnpm turbo run e2e --filter=@ogygia/postrender`.
import { fileURLToPath } from 'node:url';
import { TEST_EDGE_CERT } from '@ogygia/postrender/testing';
import { suite } from '@ogygia/tooling/e2e/config.ts';

const BUILD = fileURLToPath(import.meta.resolve('@ogygia/tooling/e2e/build.ts'));

export default suite({
	port: 3073,
	serve: fileURLToPath(new URL('./e2e/app', import.meta.url)),
	command: `node ${BUILD} && node scripts/edge-local.ts`,
	// the emulated zone: any id and token; the origin hostname its WAF rule guards; the certificate
	// it presents to origin
	env: {
		CF_ZONE_ID: 'e2e',
		CF_API_TOKEN: 'e2e',
		ORIGIN_HOST: 'localhost',
		EDGE_CERT_SHA256: TEST_EDGE_CERT.pin
	}
});
