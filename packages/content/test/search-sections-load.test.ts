import { expect, it, vi } from 'vitest';
import * as v from 'valibot';
import { content } from '../src/index.ts';
import type { Heading, Source } from '../src/index.ts';
import { site } from '../src/site/site.ts';
import { build_docs, split_sections, strip_prose } from '../src/site/search.ts';

vi.mock('../src/site/components/index.ts', () => ({}));
vi.mock('../src/site/search-sections.ts', () => {
	throw new Error('the section reader did not load');
});

const entry = {
	id: 'start/install',
	filePath: 'content/docs/00-start/00-install/+doc.svx',
	data: { title: 'Install' },
	meta: { headings: [] },
	source: async () => 'Lead.\n'
};
const loader: Source<{ headings: Heading[] }> = {
	get: async (id) => (id === entry.id ? entry : null),
	refs: async () => [entry]
};

const refused = {
	name: 'OgygiaError',
	code: 'content_search_sections_load_failed',
	message: expect.stringContaining('the section reader did not load')
};

it('a section reader that does not load fails the index build coded, with its reason', async () => {
	const { outline } = site({
		outline: content({ loader, schema: v.object({ title: v.string() }) })
	});
	await expect(build_docs(outline)).rejects.toMatchObject(refused);
});

it('a section reader that does not load fails splitSections and stripProse coded, with its reason', async () => {
	await expect(split_sections(entry)).rejects.toMatchObject(refused);
	await expect(strip_prose(entry)).rejects.toMatchObject(refused);
});
