// The types say what the values hold: folder() and git() markdown entries carry headings and links,
// and a live remote is Kit's live query, with `current` (#2279).
import { describe, expectTypeOf, it } from 'vitest';
import type { RemoteLiveQuery } from '@sveltejs/kit';
import { folder } from '../src/folder.ts';
import type { MarkdownMeta, Source } from '../src/index.ts';
import type { WithRemotes } from '../src/server.ts';

describe('content types', () => {
	it('folder() and the folder and git loaders type meta as MarkdownMeta', () => {
		expectTypeOf(folder({})).toEqualTypeOf<Source<MarkdownMeta>>();
		const loaders = () => [
			import.meta.og.loader.folder('./docs'),
			import.meta.og.loader.git('a/b:docs')
		];
		expectTypeOf<ReturnType<typeof loaders>[number]>().toEqualTypeOf<Source<MarkdownMeta>>();
	});

	it('a source says it reads at request time with dynamic', () => {
		expectTypeOf<Source>().toHaveProperty('dynamic').toEqualTypeOf<boolean | undefined>();
		const cms: Source = { dynamic: true, refs: async () => [], get: async () => null };
		expectTypeOf(cms).toExtend<Source>();
	});

	it("a live remote's query has current", () => {
		type R = WithRemotes<{ title: string }>;
		type Row = { id: string; data: { title: string } };
		const reads = (r: R) => ({ list: r.live.list()(), one: r.live.get()('a') });
		type List = ReturnType<typeof reads>['list'];
		type One = ReturnType<typeof reads>['one'];
		expectTypeOf<List>().toHaveProperty('current');
		expectTypeOf<One>().toHaveProperty('current');
		const as_kit = (
			list: List,
			one: One
		): [RemoteLiveQuery<Row[]>, RemoteLiveQuery<Row | null>] => [list, one];
		expectTypeOf(as_kit).toBeFunction();
	});
});
