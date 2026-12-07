import { describe, expect, it } from 'vitest';
import { dedent } from '@ogygia/core/plugin/utils';
import { rewrite_loaders, stamp_folder_roots } from '../src/macros/loaders.ts';

const SHADOWABLE = /(?<!globalThis\.)\b(Symbol|Object)\b/;

describe('the folder mark content writes into a module reads no name the module can shadow (#2624)', () => {
	it('a folder loader', () => {
		const { code } = rewrite_loaders(
			"export const d = import.meta.og.loader.folder('../content/docs/**/+doc.svx');"
		);
		expect(code).not.toMatch(SHADOWABLE);
	});

	it('a hand-written folder glob', () => {
		const code = stamp_folder_roots(
			dedent`
				import { folder } from '@ogygia/content';
				export const src = folder(import.meta.glob('./docs/**/+doc.svx'));
			`,
			'/app/src/lib/docs.server.ts'
		);
		expect(code).not.toBeNull();
		expect(code).not.toMatch(SHADOWABLE);
	});
});
