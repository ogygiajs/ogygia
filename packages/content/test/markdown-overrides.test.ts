import { describe, expect, it } from 'vitest';
import { compile } from 'svelte/compiler';
import { dedent } from '@ogygia/core/plugin/utils';
import { ogygiaPreprocess } from '../src/markdown/index.ts';

let n = 0;
const render = async (src: string, tags?: string[]): Promise<string> => {
	const pp = ogygiaPreprocess({ overrides: tags ? { tags } : true });
	const out = await pp.markup!({ content: src, filename: `/x/overrides-${n++}.md` });
	return (out as { code: string }).code;
};

const metadata_of = (code: string): Record<string, unknown> => {
	const m = /export const metadata = (\{.*?\});/s.exec(code);
	if (!m) throw new Error('no metadata export found');
	return JSON.parse(m[1]!) as Record<string, unknown>;
};

describe('element overrides keep what a heading and a link read', () => {
	it('a heading with inline code keeps its id, outline text and permalink label with overrides on', async () => {
		const code = await render('## Use `site()` here');
		expect(code).toContain('id="use-site-here"');
		expect(metadata_of(code).headings).toEqual([
			{ depth: 2, id: 'use-site-here', text: 'Use site() here' }
		]);
		expect(code).toContain('aria-label="Permalink to “Use site() here”"');
	});

	it('a link with inline code keeps its text in metadata.links with overrides on', async () => {
		const code = await render('[call `site()`](/api)');
		expect(metadata_of(code).links).toEqual([{ href: '/api', text: 'call site()', line: 1 }]);
	});

	it('the inline code itself still renders through the slot', async () => {
		const code = await render('## Use `site()` here');
		expect(code).toMatch(/<Og__Slot tag="code">site\(\)<\/Og__Slot>/);
		expect(() => compile(code, { generate: 'server', filename: 'a.svelte' })).not.toThrow();
	});
});
