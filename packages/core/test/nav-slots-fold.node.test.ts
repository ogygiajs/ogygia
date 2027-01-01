/**
 * The boot's link holds the places only the page navigation (runtime/router-nav.ts) reads, filled
 * only in a build that can load it: the SPA router, or the MPA handle's soft refresh. A build with
 * neither never imports the navigation, so its boot carries none of the code those places held
 * (#2587). Built for real with rolldown and minified, the build's word resolved, as the app's
 * build does.
 */
import { describe, expect, it } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';
import { core_macros } from '../macros.config.ts';
import { dedent } from '../src/contract/dedent.ts';
import { F_INTERACTION, F_MPA_NAV, F_NAV, F_ROUTER } from '../src/contract/features.ts';
import { feature_code } from './_boot-bundle.ts';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const PAGE_PARSE = /parseFromString\((``|""|''),/;

async function link(word: number, features: readonly string[]): Promise<string> {
	const dir = mkdtempSync(join(tmpdir(), 'og-nav-slots-'));
	const file = join(dir, 'entry.mjs');
	writeFileSync(
		file,
		`${dedent`
			import { make_boot_link } from ${JSON.stringify(`${SRC}runtime/boot-link.ts`)};
			export const link = make_boot_link();
		`}\n`
	);
	const bundle = await rolldown({
		input: file,
		external: [/^svelte(\/|$)/, /^\$app\//, 'esm-env', /\.svelte$/, /^node:/],
		plugins: [
			core_macros(),
			feature_code(SRC, features),
			{
				name: 'boot-word',
				resolveId: (id) => (id === 'ogygia:boot' ? '\0ogygia:boot' : null),
				load: (id) =>
					id === '\0ogygia:boot'
						? `export const HAS = ${word}; export const load_wire_codec = null;`
						: null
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
	const { output } = await bundle.generate({ format: 'esm', minify: true });
	await bundle.close();
	return output.map((o) => ('code' in o ? o.code : '')).join('\n');
}

describe("the navigation's places in the boot's link", () => {
	it('a build with neither the router nor the MPA handle carries none of their code', async () => {
		expect(await link(F_INTERACTION, ['interaction'])).not.toMatch(PAGE_PARSE);
	}, 60_000);

	it('a build with the router, or with the MPA handle, carries them', async () => {
		expect(await link(F_INTERACTION | F_ROUTER, ['interaction', 'router'])).toMatch(PAGE_PARSE);
		expect(await link(F_INTERACTION | F_MPA_NAV, ['interaction', 'mpa_nav'])).toMatch(PAGE_PARSE);
	}, 60_000);
});

it("one mask decides every navigation place: the MPA handle's bit and the router's, written as a literal so each test of it folds", () => {
	expect(F_NAV).toBe(F_MPA_NAV | F_ROUTER);
});
