// KIT-PUBLIC-ENV: a patched env module imports `ogygia:boot/kit-env`, whose body is a pure
// re-export of the runtime's reader. Rolldown follows that re-export straight to
// `runtime/kit-env.js`, so the virtual reader id is not in the island's chunk closure; the leaf
// path is, and that is what must count as reading Kit's public env.
import { afterAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { rolldown, type Plugin } from 'rolldown';
import { dedent, real_posix } from '@ogygia/core/contract';
import { kit_env_reader_module, patch_kit_module } from '../src/kit-patches.ts';
import { collectIslandDepModulepreloads } from '../src/link/island-deps.ts';

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'og-kit-env-bundle-')));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

function write(name: string, source: string): string {
	const file = path.join(dir, name);
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, source);
	return file;
}

const READER_ID = '\0ogygia:boot/kit-env';

describe('a pure re-export kit env reader (KIT-PUBLIC-ENV)', () => {
	it('a chunk closure holding the leaf runtime/kit-env.js still reads env', async () => {
		const leaf = real_posix(
			write('runtime/kit-env.js', 'export function kit_env() { return {}; }\n')
		);
		write('.svelte-kit/generated/build/env/public/payload.js', 'export const payload = {};\n');
		const env_id = real_posix(path.join(dir, '.svelte-kit/generated/build/env/public/client.js'));
		const env_source = patch_kit_module(
			dedent`
				import { payload } from './payload.js';
				const env = payload.env;

				export const PUBLIC_GREETING = "hello";
				export const PUBLIC_REGION = env.PUBLIC_REGION;
			`,
			env_id
		);
		write('.svelte-kit/generated/build/env/public/client.js', env_source);
		const entry = write(
			'og-region.aaaaaaaaaaaa.js',
			dedent`
				import { PUBLIC_REGION } from './.svelte-kit/generated/build/env/public/client.js';
				console.log(PUBLIC_REGION);
			`
		);
		const plugin: Plugin = {
			name: 'kit-env-reader',
			resolveId(source) {
				return source === 'ogygia:boot/kit-env' ? READER_ID : null;
			},
			load(id) {
				if (id === READER_ID) return kit_env_reader_module(leaf, '/_app/env.js');
				return null;
			}
		};
		const built = await rolldown({ input: entry, plugins: [plugin] });
		const { output } = await built.generate({ format: 'es' });
		await built.close();
		const chunks = output.filter((o) => o.type === 'chunk');
		const module_ids = chunks.flatMap((c) => c.moduleIds);
		// The pure re-export is eliminated: the chunk holds the leaf, never the virtual boot id.
		expect(module_ids).toContain(leaf);
		expect(module_ids).not.toContain(READER_ID);
		const map = collectIslandDepModulepreloads(
			Object.fromEntries(chunks.map((c) => [c.fileName, c])),
			[],
			null,
			null,
			null,
			null,
			null,
			null,
			leaf
		);
		expect(map.env['/og-region.aaaaaaaaaaaa.js']).toBe(true);
	});
});
