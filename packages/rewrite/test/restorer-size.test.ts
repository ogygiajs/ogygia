// The restorer is inlined into every page that restores something, so its size is every such page's
// cost. The build minifies its module (tsdown.config.ts); this holds the budget, measured the way the
// build does it, and the per-chunk call's length.
import { brotliCompressSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { minifySync } from 'rolldown/utils';
import { isScriptUrl } from '@ogygia/core/plugin/utils';
import { restore_roots, restore_with } from '../src/restore.ts';
import { restore_call } from '../src/pass.ts';

describe('the inlined restorer', () => {
	it('minified as the build does, stays inside its budget: 12.4 kB, 4.5 kB brotli', () => {
		const source = [isScriptUrl, restore_with, restore_roots]
			.map((f) => `export ${f.toString()}`)
			.join('\n');
		const min = minifySync('restore.js', source, { compress: true, mangle: true }).code;
		const brotli = brotliCompressSync(Buffer.from(min)).length;
		expect(min.length).toBeLessThan(12400);
		expect(brotli).toBeLessThan(4500);
		expect(min).not.toMatch(/\/\*|^\s*\/\//m);
	});

	it('a later chunk’s restore is one short call, its host count included', () => {
		expect(restore_call(9999).length).toBeLessThan(64);
	});
});
