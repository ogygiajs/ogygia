// The vendor adapter example's browser suite: the app built and served.
// `pnpm turbo run e2e --filter=flags-example-vendor-adapter`.
import { suite } from '@ogygia/tooling/e2e/config.ts';
import { fileURLToPath } from 'node:url';

export default suite({
	port: 3143,
	serve: fileURLToPath(new URL('.', import.meta.url)),
	env: { OGYGIA_SECRET: 'an-e2e-ogygia-secret-of-at-least-32-chars' }
});
