/**
 * The hydrate core is one `import()`, and the runtime hands its namespace around, so every export it
 * has ships. Code only a mark's feature uses lives behind that mark, never in an export of the core:
 * the head marker pass (`head`) and a peer fragment's own hydrate call (`foreign`) are in the hydrate
 * chunk exactly when the build's marks select them (#2587). Built for real with rolldown, as the
 * app's build does, from the compiler's own generated feature module (a `<name>_on` boolean folds
 * only in a minified build, as an app's is).
 */
import { describe, expect, it } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';
import { generateHydrateFeaturesSource } from '../../compiler/src/link/runtime-entry.ts';
import { core_macros } from '../macros.config.ts';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const FEATURES_ID = '\0hydrate-features';

async function hydrate_chunk(
	marks: { head: boolean; foreign: boolean },
	minify: boolean
): Promise<string> {
	const dir = mkdtempSync(join(tmpdir(), 'og-hydrate-fold-'));
	const file = join(dir, 'entry.mjs');
	writeFileSync(
		file,
		`export * as core from ${JSON.stringify(`${SRC}runtime/hydrate-core.ts`)};\n`
	);
	const features = generateHydrateFeaturesSource(
		{ complete: true, hydrate: ['load'], page: false, remoteSeeds: false, ...marks },
		`${SRC}runtime`,
		false,
		'.ts'
	).code;
	const bundle = await rolldown({
		input: file,
		external: [/^svelte(\/|$)/, /^\$app\//, 'esm-env', /\.svelte$/, /^node:/],
		plugins: [
			core_macros(),
			{
				name: 'hydrate-features',
				resolveId: (id) => (id === 'ogygia:boot/hydrate-features' ? FEATURES_ID : null),
				load: (id) => (id === FEATURES_ID ? features : null)
			}
		],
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
	const { output } = await bundle.generate({ format: 'esm', minify });
	await bundle.close();
	return output.map((o) => ('code' in o ? o.code : '')).join('\n');
}

describe('the hydrate chunk carries a mark’s code only when the mark is on', () => {
	it('the head marker pass: with `head`, not without', async () => {
		expect(await hydrate_chunk({ head: false, foreign: false }, false)).not.toContain(
			'function neutralize_head_hydration_markers'
		);
		expect(await hydrate_chunk({ head: true, foreign: false }, false)).toContain(
			'function neutralize_head_hydration_markers'
		);
	}, 60_000);

	it('a peer fragment’s own hydrate call (`__og_hydrate`), minified as an app’s build is: with `foreign`, not without', async () => {
		expect(await hydrate_chunk({ head: false, foreign: false }, true)).not.toContain(
			'__og_hydrate'
		);
		expect(await hydrate_chunk({ head: false, foreign: true }, true)).toContain('__og_hydrate');
	}, 60_000);
});
