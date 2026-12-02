// The types say what the values hold: folder() and git() markdown entries carry headings and links,
// and a live remote is Kit's live query, with `current` (#2279).
/// <reference path="../../core/ambient.d.ts" />
/// <reference path="../ambient.d.ts" />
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

	it("a live remote's query has current", () => {
		type R = WithRemotes<{ title: string }>;
		type Row = { id: string; data: { title: string } };
		expectTypeOf<ReturnType<ReturnType<R['live']['list']>>>().toEqualTypeOf<
			RemoteLiveQuery<Row[]>
		>();
		expectTypeOf<ReturnType<ReturnType<R['live']['get']>>>().toEqualTypeOf<
			RemoteLiveQuery<Row | null>
		>();
	});
});
