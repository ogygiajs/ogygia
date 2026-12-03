import { expect, it, vi } from 'vitest';
import { build_docs } from '../src/site/search.ts';
import type { Outline } from '../src/site/outline.ts';

vi.mock('../src/site/search-sections.ts', () => {
	throw new Error('the section reader did not load');
});

const collection = {
	get: async () => ({
		data: { title: 'Install' },
		meta: { headings: [] },
		source: async () => 'Lead.\n'
	})
};
const outline = {
	addresses: async () => ['start/install'],
	resolve: async () => ({ collection, record: { entryId: 'install', section: 'start' } })
} as unknown as Outline;

it('a section reader that does not load fails the index with its own error, and builds no partial index', async () => {
	await expect(build_docs(outline)).rejects.toMatchObject({
		cause: expect.objectContaining({ message: 'the section reader did not load' })
	});
});
