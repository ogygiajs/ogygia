// A site's remotes and search read as the site does: under the site's base, and (per request, in
// query mode) in the read context the site derives from the request (#2282).
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as v from 'valibot';
import { content } from '../src/index.ts';
import type { Heading, Source, SourceEntry } from '../src/index.ts';
import { site } from '../src/site/site.ts';
import { remotes } from '../src/site/server.ts';
import type { NavLeaf, NavTree } from '../src/site/types.ts';
import { __set_request_event } from '../../core/test/_stubs/app-server.ts';
import { region } from '@ogygia/core';
import { dedent } from '@ogygia/core/plugin/utils';
import type { Component } from 'svelte';
import OverrideBody from './fixtures/OverrideBody.svelte';
import Shout from './fixtures/Shout.svelte';

type Meta = { headings: Heading[] };

function fromArray(entries: SourceEntry<Meta>[]): Source<Meta> {
	const map = new Map(entries.map((e) => [e.id, e]));
	return { get: async (id) => map.get(id) ?? null, refs: async () => entries.slice() };
}

const page = (id: string, n: number, data: Record<string, unknown>) =>
	({
		id,
		filePath: `content/docs/0${n}-${id}/+doc.svx`,
		order: [n],
		data,
		meta: { headings: [] },
		source: async () => dedent`
			# ${String(data.title)}

			The ${id} page.
		`
	}) as unknown as SourceEntry<Meta>;

const docs = () =>
	content({
		loader: fromArray([
			page('install', 0, { title: 'Install' }),
			page('secret', 1, { title: 'Secret', draft: true })
		]),
		schema: v.object({ title: v.string(), draft: v.optional(v.boolean(), false) }),
		filter: (e, ctx) => !e.data.draft || ctx.preview === true
	});

const mounted = () =>
	site({
		outline: docs(),
		base: '/docs',
		context: (event) =>
			(event.cookies as { get(n: string): string | undefined } | undefined)?.get('preview')
				? { preview: true }
				: {}
	});

/** A query remote's request: its URL is the remote endpoint; the preview rides a cookie. */
const request = (preview: boolean) => ({
	url: new URL('https://x.dev/_app/remote/x'),
	cookies: { get: (n: string) => (preview && n === 'preview' ? '1' : undefined) }
});

const hrefs = (tree: NavTree) =>
	tree.filter((n): n is NavLeaf => n.kind === 'leaf').map((l) => l.href);

afterEach(() => {
	__set_request_event(null);
});

describe("a site's remotes read under the site's base", () => {
	it('nav, meta and page hrefs carry the base given to site()', async () => {
		const r = remotes(mounted());
		expect(hrefs(await r.nav())).toEqual(['/docs/install']);
		expect(hrefs((await r.meta()).nav)).toEqual(['/docs/install']);
		expect((await r.page('install'))?.href).toBe('/docs/install');
	});

	it('search hits carry the base given to site(), from the remote and from site.search', async () => {
		const s = mounted();
		expect((await s.search('install')).map((h) => h.href)).toEqual(['/docs/install']);
		expect((await remotes(s).search('install')).map((h) => h.href)).toEqual(['/docs/install']);
	});

	it('a base given to remotes() still wins', async () => {
		expect(hrefs(await remotes(mounted(), { base: '/guide' }).nav())).toEqual(['/guide/install']);
	});
});

describe('a body crossing the page remote renders inside the site', () => {
	it('its prose links resolve and its element overrides apply', async () => {
		const s = site({
			outline: content({
				loader: fromArray([
					{
						...page('install', 0, { title: 'Install' }),
						body: region(OverrideBody, {})
					} as unknown as SourceEntry<Meta>,
					page('usage', 1, { title: 'Usage' })
				]),
				schema: v.object({ title: v.string() })
			}),
			base: '/docs',
			components: { blockquote: Shout as Component<Record<string, unknown>> }
		});
		const html = String((await remotes(s).page('install'))?.entry.body?.html);
		expect(html).toContain('href="/docs/usage#more"');
		expect(html).toContain('<strong data-shout');
	});
});

async function page_without(lost: string): Promise<void> {
	vi.resetModules();
	vi.doMock(lost, () => {
		throw new Error('chunk lost');
	});
	try {
		const { remotes: fresh } = await import('../src/site/server.ts');
		const s = site({
			outline: content({
				loader: fromArray([
					{
						...page('install', 0, { title: 'Install' }),
						body: region(OverrideBody, {})
					} as unknown as SourceEntry<Meta>
				]),
				schema: v.object({ title: v.string() })
			})
		});
		await expect(fresh(s).page('install')).rejects.toThrow(/chunk lost|mocking/);
	} finally {
		vi.doUnmock(lost);
		vi.resetModules();
	}
}

describe('a body the page remote cannot scope', () => {
	it('a @ogygia/core that does not load rejects the page, and never sends an unscoped body', async () => {
		await page_without('@ogygia/core');
	});

	it('a body scope that does not load rejects the page, and never sends an unscoped body', async () => {
		await page_without('../src/site/components/BodyScope.svelte');
	});
});

describe("a site's query remotes read in the request's context", () => {
	it('a query-mode page remote returns a draft when the site derives a preview context', async () => {
		const r = remotes(mounted(), { modes: { page: 'query', nav: 'query' } });
		__set_request_event(request(true));
		expect((await r.page('secret'))?.entry.data.title).toBe('Secret');
		expect(hrefs(await r.nav())).toEqual(['/docs/install', '/docs/secret']);
		__set_request_event(request(false));
		expect(await r.page('secret')).toBeNull();
	});

	it('a prerendered remote reads the public projection, whatever the request', async () => {
		const r = remotes(mounted());
		__set_request_event(request(true));
		expect(await r.page('secret')).toBeNull();
		expect(hrefs(await r.nav())).toEqual(['/docs/install']);
	});
});
