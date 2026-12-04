import { expect, it, vi } from 'vitest';

vi.mock('../src/markdown/page-parse.ts', () => ({
	page_parse: () => {
		throw new Error('the page cannot be read');
	}
}));

it('a page mdsvex refuses at no known place is named without a line', async () => {
	const { split_sections } = await import('../src/site/search.ts');
	const refused = split_sections({ source: async () => 'x', meta: { headings: [] } });
	await expect(refused).rejects.toMatchObject({
		code: 'content_search_page_refused',
		message: expect.stringContaining(
			'cannot read a page, mdsvex refuses it: the page cannot be read'
		)
	});
});
