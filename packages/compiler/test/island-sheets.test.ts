import { describe, expect, test } from 'vitest';
import { dedent } from '@ogygia/core/contract';
import { add_island_sheets, island_sheets, type SheetChunk } from '../src/link/island-sheets.ts';

const chunk = (over: Partial<SheetChunk>): SheetChunk => ({ type: 'chunk', code: 'x;', ...over });

describe('island_sheets', () => {
	test('an island file lists the CSS of every chunk it reaches, dynamic imports too, relative to it', () => {
		const bundle: Record<string, SheetChunk> = {
			'_app/immutable/og-region.a.js': chunk({
				imports: ['_app/immutable/chunks/shared.js'],
				dynamicImports: ['_app/immutable/chunks/lazy.js'],
				viteMetadata: { importedCss: new Set(['_app/immutable/assets/own.css']) }
			}),
			'_app/immutable/chunks/shared.js': chunk({
				imports: ['_app/immutable/og-region.a.js'],
				viteMetadata: { importedCss: ['_app/immutable/assets/shared.css'] }
			}),
			'_app/immutable/chunks/lazy.js': chunk({
				dynamicImports: ['_app/immutable/chunks/deeper.js']
			}),
			'_app/immutable/chunks/deeper.js': chunk({
				viteMetadata: { importedCss: new Set(['_app/immutable/assets/deeper.css']) }
			}),
			'_app/immutable/assets/own.css': { type: 'asset' }
		};
		expect(island_sheets(bundle, '_app/immutable/og-region.a.js')).toEqual([
			'./assets/deeper.css',
			'./assets/own.css',
			'./assets/shared.css'
		]);
	});

	test('a CSS file above the island file is named from it', () => {
		const bundle = {
			'_app/immutable/islands/og-region.a.js': chunk({
				viteMetadata: { importedCss: ['_app/immutable/assets/a.css'] }
			})
		};
		expect(island_sheets(bundle, '_app/immutable/islands/og-region.a.js')).toEqual([
			'../assets/a.css'
		]);
	});
});

describe('add_island_sheets', () => {
	test('an island file that brings CSS ends with its list as __og_css; one with none is left as it is', () => {
		const bundle: Record<string, SheetChunk> = {
			'og-region.a.js': chunk({ viteMetadata: { importedCss: ['assets/a.css'] } }),
			'og-region.b.js': chunk({}),
			'other.js': chunk({ viteMetadata: { importedCss: ['assets/o.css'] } })
		};
		add_island_sheets(bundle, ['og-region.a.js', 'og-region.b.js']);
		expect(bundle['og-region.a.js'].code?.split('\n')).toEqual([
			'x;',
			'export const __og_css = ["./assets/a.css"];',
			''
		]);
		expect(bundle['og-region.b.js'].code).toBe('x;');
		expect(bundle['other.js'].code).toBe('x;');
	});

	test('the list goes before the source map and debug id comments a built file ends with', () => {
		const bundle: Record<string, SheetChunk> = {
			'og-region.a.js': chunk({
				code: dedent`
					x;
					//# debugId=1
					//# sourceMappingURL=og-region.a.js.map
				`,
				viteMetadata: { importedCss: ['assets/a.css'] }
			})
		};
		add_island_sheets(bundle, ['og-region.a.js']);
		expect(bundle['og-region.a.js'].code?.split('\n')).toEqual([
			'x;',
			'export const __og_css = ["./assets/a.css"];',
			'//# debugId=1',
			'//# sourceMappingURL=og-region.a.js.map',
			''
		]);
	});
});
