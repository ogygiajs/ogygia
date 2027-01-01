import { expect, it, vi } from 'vitest';
import { dedent } from '@ogygia/core/plugin/utils';

const loaded = vi.hoisted(() => ({ compiler: false, build_messages: false }));

vi.mock('@ogygia/compiler', () => {
	loaded.compiler = true;
	return {};
});
vi.mock('../src/messages/build.ts', () => {
	loaded.build_messages = true;
	return {};
});

it('the search index reads a page without loading the compiler or the build messages', async () => {
	const { split_sections, strip_prose } = await import('../src/site/search.ts');
	const page = {
		source: async () => dedent`
			Lead.

			## Setup

			Run it.
		`,
		meta: { headings: [{ depth: 2, id: 'setup', text: 'Setup' }] }
	};
	expect((await split_sections(page)).map((s) => s.text)).toEqual(['Lead.', 'Run it.']);
	expect(await strip_prose(page)).toBe('Lead. Setup Run it.');
	expect(loaded).toEqual({ compiler: false, build_messages: false });
});
