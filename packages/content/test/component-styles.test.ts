// Every style a shipped component carries sits in `@layer ogygia`, as the theme files do, so any
// plain app rule wins over it without a specificity fight (#2287).
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { compile } from 'svelte/compiler';
import { describe, expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const components = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
	.filter((f) => f.endsWith('.svelte'))
	.filter((f) => readFileSync(`${SRC}${f}`, 'utf8').includes('<style'));

/** The CSS's top-level statements: each at-rule's prelude, or a rule's selector. */
function top_level(css: string): string[] {
	const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
	const out: string[] = [];
	let depth = 0;
	let start = 0;
	for (let i = 0; i < text.length; i++) {
		const ch = text[i];
		if (ch === '{') {
			if (depth === 0) out.push(text.slice(start, i).trim());
			depth++;
		} else if (ch === '}') {
			depth--;
			if (depth === 0) start = i + 1;
		} else if (ch === ';' && depth === 0) {
			out.push(text.slice(start, i).trim());
			start = i + 1;
		}
	}
	return out;
}

describe('component styles are layered', () => {
	it('some components carry styles', () => {
		expect(components.length).toBeGreaterThan(0);
	});

	it.each(components)('%s puts every rule in @layer ogygia', (file) => {
		const { css } = compile(readFileSync(`${SRC}${file}`, 'utf8'), {
			filename: file,
			css: 'external',
			experimental: { async: true }
		});
		expect(top_level(css?.code ?? '').filter((s) => s !== '@layer ogygia')).toEqual([]);
	});
});
