// Test stub for `ogygia:boot/kit-env` (the real one binds the runtime's reader to the build's own
// identity, as here to the test server stub's, and to its `env.js`: this stub's app serves it at
// test/browser/fixtures/kit-app/env.js). `reader_of` is another reader, of another build.
import { env_reader } from '../../src/runtime/kit-env.ts';
import type { KitEnvReaderModule } from '../../src/contract/virtual-modules.ts';
import { load_module } from './kit-env-load.ts';
import { FIXTURE_BUILD } from './server.kit-env.ts';

export const reader_of = (
	build: string,
	load: (query: string) => Promise<unknown> = load_module
): KitEnvReaderModule => env_reader(build, load);

export const { kit_env, load_env, env_read, tell_unserved } = reader_of(FIXTURE_BUILD);
