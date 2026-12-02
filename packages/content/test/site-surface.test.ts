// What a site says when it cannot do what it was asked, and what its checks judge (#2284).
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as v from 'valibot';
import { content } from '../src/index.ts';
import type { Source, SourceEntry } from '../src/index.ts';
import { site } from '../src/site/site.ts';
import { outline, pick } from '../src/site/outline.ts';
import { links } from '../src/site/checks.ts';
import { CONTENT_ERRORS } from '../src/messages/runtime.ts';
import { render } from 'svelte/server';
import type { Component } from 'svelte';
import Doc from '../src/site/components/Doc.svelte';
import BlogPost from '../src/site/components/BlogPost.svelte';

type Meta = Record<string, unknown>;

function corpus(meta_by_id: Record<string, Meta>) {
	const entries: SourceEntry<Meta>[] = Object.entries(meta_by_id).map(([id, meta], i) => ({
		id,
		filePath: `content/docs/0${i}-${id}/+doc.svx`,
		order: [i],
		data: { title: id },
		meta
	}));
	const map = new Map(entries.map((e) => [e.id, e]));
	const source: Source<Meta> = {
		get: async (id) => map.get(id) ?? null,
		refs: async () => entries.slice()
	};
	return content({ loader: source, schema: v.object({ title: v.string() }) });
}

afterEach(() => vi.restoreAllMocks());

describe('site({ redirects }) over an outline already woven', () => {
	it('tells the app its redirects are not used', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		site({ outline: outline(corpus({ a: {} })), redirects: () => undefined });
		expect(
			warn.mock.calls.filter((c) => String(c[0]).includes('content_site_redirects_ignored'))
		).toHaveLength(1);
	});
});

describe('links() judges a bare page id', () => {
	it('reports a bare id that names no page, and passes one that does', async () => {
		const s = site({
			outline: corpus({
				guide: {
					headings: [],
					links: [
						{ href: 'install', text: 'install' },
						{ href: 'nope', text: 'nope' },
						{ href: 'install#missing', text: 'anchor' },
						{ href: 'diagram.png', text: 'asset' }
					]
				},
				install: { headings: [{ id: 'run', depth: 2, text: 'Run' }], links: [] }
			}),
			checks: [links()]
		});
		expect((await s.check({ base: '/docs' })).map((f) => f.message)).toEqual([
			'\'nope\': missing page — link text "nope"',
			'\'install#missing\': missing anchor #missing — link text "anchor"'
		]);
	});
});

describe('an outline that cannot be built', () => {
	it('throws content_outline_invalid, naming every problem', async () => {
		const err = await outline([pick(corpus({ a: {} }), 'zzz')])
			.addresses()
			.catch((e: unknown) => e);
		expect((err as { code?: string }).code).toBe('content_outline_invalid');
		expect(String((err as Error).message)).toContain("pick id 'zzz' not found");
		expect(String((err as Error).message)).not.toContain('pharos');
	});

	it('marks a pick with a content key, not the retired name', () => {
		const p = pick(corpus({ a: {} }), 'a') as unknown as Record<symbol, unknown>;
		expect(p[Symbol.for('ogygia.content.selection')]).toBe(true);
	});
});

describe('the search engine message', () => {
	it('names Orama as a dependency of @ogygia/content, not an optional peer', () => {
		const m = CONTENT_ERRORS.content_search_engine_missing;
		expect(`${m.text()} ${m.details()}`).not.toMatch(/optional/);
	});
});

describe('a page with no title', () => {
	it('is named by its entry id in Doc and BlogPost, as the sidebar names it', async () => {
		const view = {
			slug: 'fr/guide/x',
			href: '/fr/guide/x',
			entry: { id: 'guide/x', data: {} },
			section: '',
			crumbs: [],
			headings: [],
			trail: { related: [], suggested: [] }
		};
		for (const C of [Doc, BlogPost]) {
			const { body } = await render(C as Component<Record<string, unknown>>, {
				props: { view, pager: false, toc: false }
			});
			expect(body).toMatch(/<h1[^>]*>guide\/x<\/h1>/);
		}
	});
});

describe('emit.search', () => {
	it('takes no options: search.json is the same under every mount', () => {
		const s = site({ outline: corpus({ a: {} }) });
		// @ts-expect-error emit.search takes no options
		s.emit.search({ base: '/docs' });
		expect(typeof s.emit.search()).toBe('function');
	});
});
