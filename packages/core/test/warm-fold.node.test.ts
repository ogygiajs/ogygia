/**
 * The boot carries the island warm (runtime/island-warm.ts: an island's `import()` started before
 * its region needs it) only where the build's marks select the `warm` feature: a build whose every
 * island wakes on `load` has nothing to warm, so its boot has no warm code, even with the
 * interaction feature that warms on hover (#2587). Built for real with rolldown, as the app's build
 * does.
 */
import { describe, expect, it } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';
import { core_macros } from '../macros.config.ts';
import { dedent } from '../src/contract/dedent.ts';
import { feature_code } from './_boot-bundle.ts';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));

async function boot(features: readonly string[]): Promise<string> {
	const dir = mkdtempSync(join(tmpdir(), 'og-warm-fold-'));
	const file = join(dir, 'entry.mjs');
	writeFileSync(
		file,
		`${dedent`
			import { boot } from ${JSON.stringify(`${SRC}runtime/core.ts`)};
			boot();
		`}\n`
	);
	const bundle = await rolldown({
		input: file,
		external: [/^svelte(\/|$)/, /^\$app\//, 'esm-env', /\.svelte$/, /^node:/],
		plugins: [core_macros(), feature_code(SRC, features)],
		transform: {
			define: {
				'import.meta.env.DEV': 'false',
				'import.meta.env.MODE': '"production"',
				__OGYGIA_DEVTOOLS__: 'false',
				__OGYGIA_RULES__: 'false'
			}
		},
		logLevel: 'silent'
	});
	const { output } = await bundle.generate({ format: 'esm', minify: false });
	await bundle.close();
	return output.map((o) => ('code' in o ? o.code : '')).join('\n');
}

describe('the boot carries the island warm only with the warm feature', () => {
	it("a build whose islands all wake on 'load' (interaction on, warm off): none", async () => {
		expect(await boot(['interaction'])).not.toContain('function warm_island_module');
	}, 60_000);

	it('a build with the warm feature: there', async () => {
		expect(await boot(['interaction', 'warm'])).toContain('function warm_island_module');
	}, 60_000);
});
