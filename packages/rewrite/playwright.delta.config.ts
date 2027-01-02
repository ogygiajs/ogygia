// @ogygia/rewrite's server-delta specs (e2e/server-delta.spec.ts): the restore lab built again with
// its router's serverDelta on (OGYGIA_LAB_SERVER_DELTA=1), so a navigation's server skips a region
// the browser already has. The other specs keep the default router (playwright.config.ts).
import { fileURLToPath } from 'node:url';
import { suite } from '@ogygia/tooling/e2e/config.ts';

export default {
	...suite({
		port: 3096,
		serve: fileURLToPath(new URL('./e2e/app', import.meta.url)),
		ready: '/restore-lab/keep-a',
		env: { OGYGIA_LAB_SERVER_DELTA: '1' },
		report: 'server-delta'
	}),
	testMatch: /server-delta\.spec\.ts$/
};
