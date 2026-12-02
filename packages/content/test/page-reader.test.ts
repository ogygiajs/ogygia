// Every way a page is framed reads it as the same reader: its slug (so its version and language) and
// the site's request context (so its preview). Frame, a standalone Sidebar and a custom outline that
// still offers slug_for.
import { render } from 'svelte/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as v from 'valibot';
import { content } from '../src/index.ts';
import type { Heading, Source, SourceEntry } from '../src/index.ts';
import { site } from '../src/site/site.ts';
import { dimensions } from '../src/site/dimensions.ts';
import Sidebar from '../src/site/components/Sidebar.svelte';
import FrameLinks from './fixtures/FrameLinks.svelte';
import { page } from '../../core/test/_stubs/app-state.ts';

type Meta = { headings: Heading[] };

function fromArray(entries: SourceEntry<Meta>[]): Source<Meta> {
	const map = new Map(entries.map((e) => [e.id, e]));
	return { get: async (id) => map.get(id) ?? null, refs: async () => entries.slice() };
}

const entry = (id: string, n: number, data: Record<string, unknown>) =>
	({
		id,
		filePath: `docs/00-guide/0${n}-${id.split('/').pop()}/+doc.svx`,
		order: [0, n],
		data,
		meta: { headings: [] }
	}) as unknown as SourceEntry<Meta>;

const lang = (l: string) =>
	content({
		loader: fromArray([
			entry('guide/a', 0, { title: `A ${l}` }),
			entry('guide/b', 1, { title: `B ${l}` }),
			entry('guide/secret', 2, { title: 'Secret', draft: true })
		]),
		schema: v.object({ title: v.string(), draft: v.optional(v.boolean(), false) }),
		filter: (e, ctx) => !e.data.draft || ctx.preview === true
	});

const localized = () => {
	const en = lang('en');
	const fr = lang('fr');
	return site({
		outline: dimensions({
			axes: { locale: { values: ['en', 'fr'], default: 'en' } },
			resolve: ({ locale }) => (locale === 'fr' ? fr : en)
		}),
		base: '/docs',
		context: (event) =>
			(event.cookies as { get(n: string): string | undefined } | undefined)?.get('preview')
				? { preview: true }
				: {}
	});
};

const preview_request = new Map<unknown, unknown>([
	[
		'__request__',
		{
			page,
			event: {
				url: new URL('https://x.dev/docs/fr/guide/a'),
				cookies: { get: (n: string) => (n === 'preview' ? '1' : undefined) }
			}
		}
	]
]);

const hrefs = (html: string) => [...html.matchAll(/<a\b[^>]*?\shref="([^"]*)"/g)].map((m) => m[1]);

afterEach(() => {
	page.url = new URL('http://localhost/');
	page.params = {};
	vi.restoreAllMocks();
});

describe('a page under Frame', () => {
	it('resolves its bare links in its language, and a preview draft under the preview', async () => {
		page.url = new URL('http://localhost/docs/fr/guide/a');
		page.params = { slug: 'fr/guide/a' };
		const { body } = await render(FrameLinks, {
			props: { site: localized() },
			context: preview_request
		});
		expect(hrefs(body).filter((h) => h !== '#og-main')).toEqual([
			'/docs/fr/guide/b',
			'/docs/fr/guide/secret'
		]);
	});
});

describe('a standalone Sidebar', () => {
	it("shows the page's own language", async () => {
		page.url = new URL('http://localhost/docs/fr/guide/a');
		page.params = { slug: 'fr/guide/a' };
		const { body } = await render(Sidebar, { props: { site: localized(), base: '/docs' } });
		expect(hrefs(body)).toEqual(['/docs/fr/guide/a', '/docs/fr/guide/b']);
	});

	it('opens a collapsed group that holds the current page, with or without a trailing slash', async () => {
		page.url = new URL('http://localhost/docs/ref/b/');
		const { body } = await render(Sidebar, {
			props: {
				nav: [
					{
						kind: 'group',
						label: 'Reference',
						collapsed: true,
						items: [{ kind: 'leaf', slug: 'ref/b', href: '/docs/ref/b', title: 'B' }]
					}
				]
			}
		});
		expect(body).toMatch(/<details class="og-nav-fold" open/);
		expect(body).toContain('aria-current="page"');
	});
});

describe('a page rendered with no request (a client render)', () => {
	it('reads the public projection without asking the site context, so nothing throws or logs', async () => {
		const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
		page.url = new URL('http://localhost/docs/fr/guide/a');
		page.params = { slug: 'fr/guide/a' };
		const s = site({
			outline: localized().outline,
			base: '/docs',
			context: (event) => ((event.cookies as { get(n: string): string }).get('p') ? {} : {})
		});
		const { body } = await render(Sidebar, { props: { site: s, base: '/docs' } });
		expect(hrefs(body)).toEqual(['/docs/fr/guide/a', '/docs/fr/guide/b']);
		expect(errors).not.toHaveBeenCalled();
	});
});

describe('a custom outline that still offers slug_for', () => {
	it('is told, once, that related links no longer read it', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const base = lang('en');
		const inner = site({ outline: base }).outline;
		const custom = {
			tree: inner.tree.bind(inner),
			resolve: inner.resolve.bind(inner),
			addresses: inner.addresses.bind(inner),
			neighbors: inner.neighbors.bind(inner),
			alias: inner.alias.bind(inner),
			aliases: inner.aliases.bind(inner),
			slug_for: async () => 'guide/b'
		};
		const s = site({ outline: custom });
		await s.page('guide/a');
		await s.page('guide/b');
		expect(
			warn.mock.calls.filter((c) => String(c[0]).includes('content_outline_slug_for_unread'))
		).toHaveLength(1);
	});
});
