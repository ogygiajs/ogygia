import { configDefaults, defineConfig, mergeConfig } from 'vitest/config';
import { pluginTests } from '@ogygia/config/vitest';

/** The PeerMount rig's walks from where each planted bug forks, and the thaw, probe and endpoint
 *  rigs' (ThawNotices, DeployThaw, PeerProbe, PeerEndpoint) walks from where each planted bug forks
 *  and walks told apart: run only in the `formal-rig` job (e2e.yml), with `OGYGIA_FORMAL_RIG=1`. */
const FORMAL_RIG_FILES = [
	'test/formal-peer-mount-forks.test.ts',
	'test/formal-thaw-notices-forks.test.ts',
	'test/formal-thaw-notices-apart.test.ts',
	'test/formal-deploy-thaw-forks.test.ts',
	'test/formal-deploy-thaw-apart.test.ts',
	'test/formal-peer-probe-forks.test.ts',
	'test/formal-peer-probe-apart.test.ts',
	'test/formal-peer-endpoint-forks.test.ts',
	'test/formal-peer-endpoint-apart.test.ts'
];

export default mergeConfig(
	defineConfig(pluginTests()),
	defineConfig({
		test: {
			exclude: [
				...configDefaults.exclude,
				...(process.env.OGYGIA_FORMAL_RIG === '1' ? [] : FORMAL_RIG_FILES)
			]
		}
	})
);
