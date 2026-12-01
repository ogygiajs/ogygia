import { describe, expect, it } from 'vitest';
import * as v from 'valibot';
import { content } from '../src/index.ts';
import type { Heading, Source, SourceEntry } from '../src/index.ts';
// Import from the submodules, not the barrel — the barrel re-exports `.svelte` chrome that vitest
// (no svelte plugin here) can't parse.
import { outline, pick } from '../src/site/outline.ts';
import { site as siteRaw, mountBase } from '../src/site/site.ts';
import { links } from '../src/site/checks.ts';
import type { NavGroup, NavLeaf, NavTree } from '../src/site/types.ts';

// Test shim: keep the positional call style in the fixtures; the real API is `mint_site({ outline, …opts })`.
const mint_site = (
	outlineArg: Parameters<typeof siteRaw>[0]['outline'],
	opts: Partial<Parameters<typeof siteRaw>[0]> = {}
) => siteRaw({ outline: outlineArg, ...opts });
import { remarkLinks } from '../src/markdown/remark-links.ts';
import { rehypeOverrides, SLOT_TAG } from '../src/markdown/rehype-overrides.ts';
import {
	build_docs,
	orama_engine,
	rerank,
	split_sections,
	strip_prose
} from '../src/site/search.ts';
import { dedent } from '@ogygia/core/plugin/utils';

type Meta = { headings: Heading[] };

/** In-memory source for fixtures (the lib no longer ships `fromArray`). Optional `groups` supplies
 *  the section-decoration facet (folder()/CMS provide it in production). */
function fromArray(
	entries: SourceEntry<Meta>[],
	groupMap?: Map<string, { label?: string }>
): Source<Meta> {
	const map = new Map(entries.map((e) => [e.id, e]));
	return {
		get: async (id) => map.get(id) ?? null,
		refs: async () => entries.slice(),
		...(groupMap ? { groups: async () => groupMap } : {})
	};
}

/** Sibling order (per id level) read off a fixture's `NN-` filePath — mirrors what `folder()` computes. */
function orderOf(id: string, filePath: string): number[] {
	const parts = filePath.replace(/\\/g, '/').split('?')[0].split('/').filter(Boolean);
	const last = parts[parts.length - 1] ?? '';
	if (/^(\+doc|index)\./.test(last) || last.startsWith('+')) parts.pop();
	else if (parts.length) parts[parts.length - 1] = last.replace(/\.[^.]+$/, '');
	const idDepth = id.split('/').filter(Boolean).length;
	const tail = parts.slice(-idDepth);
	return tail.map((seg) => {
		const m = seg.match(/^(\d+)-/);
		return m ? Number(m[1]) : Number.MAX_SAFE_INTEGER;
	});
}

const docSchema = v.object({
	title: v.string(),
	summary: v.optional(v.string(), ''),
	badge: v.optional(v.string()),
	related: v.optional(v.array(v.string()), [])
});

/** A page fixture as the source yields it — clean id + NN- filePath + derived `order` (like folder()). */
function page(
	id: string,
	filePath: string,
	data: Record<string, unknown>,
	headings: Heading[] = []
): SourceEntry<Meta> {
	return { id, filePath, order: orderOf(id, filePath), data, meta: { headings } };
}

function docsFixture() {
	return content({
		loader: fromArray([
			page('start/install', 'content/docs/00-start/00-install/+doc.svx', { title: 'Install' }),
			page('start/first-island', 'content/docs/00-start/01-first-island/+doc.svx', {
				title: 'First island'
			}),
			page(
				'regions/unified',
				'content/docs/01-regions/00-unified/+doc.svx',
				{ title: 'Unified regions', related: ['regions/held'] },
				[{ depth: 2, id: 'why', text: 'Why' }]
			),
			page('regions/held', 'content/docs/01-regions/01-held/+doc.svx', { title: 'Held regions' }),
			page('data-state/stores', 'content/docs/02-data-state/00-stores/+doc.svx', {
				title: 'Stores'
			})
		]),
		schema: docSchema,
		relations: (self) => ({ related: self })
	});
}

/** A source-bearing fixture (entries carry raw markdown) for the search projection + engine. */
function searchable() {
	return content({
		loader: fromArray([
			{
				id: 'start/install',
				filePath: 'content/docs/00-start/00-install/+doc.svx',
				data: { title: 'Install' },
				meta: { headings: [{ depth: 2, id: 'setup', text: 'Setup' }] },
				source: async () =>
					dedent`
						# Install

						Get started fast.

						## Setup

						Run the installer with npm.
					`
			},
			{
				id: 'regions/held',
				filePath: 'content/docs/01-regions/00-held/+doc.svx',
				data: { title: 'Held regions' },
				meta: { headings: [] },
				source: async () => dedent`
					# Held

					Server chosen islands.
				`
			}
		]),
		schema: docSchema
	});
}

const groups = (tree: NavTree) => tree.filter((n): n is NavGroup => n.kind === 'group');
const leaves = (g: NavGroup) => g.items.filter((n): n is NavLeaf => n.kind === 'leaf');

describe('outline — convention (bare collection)', () => {
	it('groups by section, orders by NN-, titles from data', async () => {
		const tree = await mint_site(docsFixture()).nav();
		const gs = groups(tree);
		expect(gs.map((g) => g.label)).toEqual(['Start', 'Regions', 'Data State']);
		expect(leaves(gs[0]).map((l) => l.title)).toEqual(['Install', 'First island']);
		expect(leaves(gs[0]).map((l) => l.slug)).toEqual(['start/install', 'start/first-island']);
	});

	it('applies the mount base to hrefs, slugs stay bare', async () => {
		const tree = await mint_site(docsFixture()).nav({ base: '/docs' });
		const first = leaves(groups(tree)[0])[0];
		expect(first.slug).toBe('start/install');
		expect(first.href).toBe('/docs/start/install');
	});
});

describe('address seams — group slug + trail scope', () => {
	// Two topics, each a group with its own collection; ids are `topic/page`.
	const svelteDocs = () =>
		content({
			loader: fromArray([
				page('runes/state', 'svelte/00-runes/00-state/+doc.svx', { title: 'State' }),
				page('runes/derived', 'svelte/00-runes/01-derived/+doc.svx', { title: 'Derived' })
			]),
			schema: docSchema
		});
	const kitDocs = () =>
		content({
			loader: fromArray([
				page('routing/pages', 'kit/00-routing/00-pages/+doc.svx', { title: 'Pages' })
			]),
			schema: docSchema
		});

	it('group `slug` drops a segment from the ADDRESS while nav/id keep structure', async () => {
		const site = mint_site([
			{
				label: 'Svelte',
				items: svelteDocs(),
				base: 'docs/svelte',
				slug: (id) => id.split('/').pop()!
			}
		]);
		// Addresses (prerender slugs) use the dropped-segment policy…
		const addresses = (await site.entries()).map((e) => e.slug).sort();
		expect(addresses).toEqual(['docs/svelte/derived', 'docs/svelte/state']);
		// …and resolve by the shortened address works.
		expect(await site.page('docs/svelte/state')).not.toBeNull();
		// …while nav STRUCTURE is unchanged: the `runes` section grouping is still there (id-derived).
		const tree = await site.nav();
		const svelte = groups(tree)[0] as NavGroup;
		expect(svelte.items.some((n) => n.kind === 'group' && n.label === 'Runes')).toBe(true);
	});

	it("trail: 'group' stops prev/next at the section boundary; 'site' crosses it", async () => {
		const spec = () => [
			{ label: 'Svelte', items: svelteDocs(), base: 'svelte' },
			{ label: 'Kit', items: kitDocs(), base: 'kit' }
		];
		// last Svelte page: site → next is the first Kit page; group → no next.
		const across = await mint_site(spec(), { trail: 'site' }).page('svelte/runes/derived');
		expect(across?.trail.next?.slug).toBe('kit/routing/pages');
		const grouped = await mint_site(spec(), { trail: 'group' }).page('svelte/runes/derived');
		expect(grouped?.trail.next).toBeUndefined();
		// within a section, group still links
		const inner = await mint_site(spec(), { trail: 'group' }).page('svelte/runes/state');
		expect(inner?.trail.next?.slug).toBe('svelte/runes/derived');
	});
});

describe('outline — group label from the source groups() facet', () => {
	it('overrides a section label via groups() (folder()/CMS supply it as data)', async () => {
		// The decoration is deliberately tiny: just `label`. Ordering belongs to `entry.order`, and
		// chrome behavior (collapsing, badges) to the explicit spec — never smuggled through decoration.
		const docs = content({
			loader: fromArray(
				[
					page('start/install', 'content/docs/00-start/00-install/+doc.svx', { title: 'Install' }),
					page('data-state/stores', 'content/docs/02-data-state/00-stores/+doc.svx', {
						title: 'Stores'
					})
				],
				new Map([['data-state', { label: 'Data & state' }]])
			),
			schema: docSchema
		});
		const tree = await mint_site(docs).nav();
		const ds = groups(tree).find((g) =>
			g.items.some((i) => i.kind === 'leaf' && i.slug.startsWith('data-state'))
		);
		expect(ds?.label).toBe('Data & state');
	});
});

describe('site — brains', () => {
	it('entries() yields every leaf slug in reading order', async () => {
		const site = mint_site(docsFixture());
		expect((await site.entries()).map((e) => e.slug)).toEqual([
			'start/install',
			'start/first-island',
			'regions/unified',
			'regions/held',
			'data-state/stores'
		]);
	});

	it('doc() returns section, headings, and order-based trail', async () => {
		const site = mint_site(docsFixture());
		const view = await site.page('start/install', { base: '/docs' });
		expect(view?.section).toBe('Start');
		expect(view?.href).toBe('/docs/start/install');
		expect(view?.trail.next?.slug).toBe('start/first-island');
		expect(view?.trail.next?.href).toBe('/docs/start/first-island');
		expect(view?.trail.prev).toBeUndefined();
	});

	it('doc() headings ride through from meta', async () => {
		const view = await mint_site(docsFixture()).page('regions/unified');
		expect(view?.headings).toEqual([{ depth: 2, id: 'why', text: 'Why' }]);
	});

	it('prevNext "graph" prefers related, falls back to order', async () => {
		const site = mint_site(docsFixture(), { prevNext: 'graph' });
		const withRel = await site.page('regions/unified');
		expect(withRel?.trail.suggested.map((r) => r.slug)).toEqual(['regions/held']); // from `related`
		const noRel = await site.page('start/install');
		expect(noRel?.trail.suggested.map((r) => r.slug)).toEqual(['start/first-island']); // order fallback
	});

	it('doc() returns null for an unknown slug', async () => {
		expect(await mint_site(docsFixture()).page('nope/missing')).toBeNull();
	});
});

describe('outline — multi-collection arrangement', () => {
	function apiFixture() {
		return content({
			loader: fromArray([
				page('button', 'api/00-button.json', { title: 'Button' }),
				page('input', 'api/01-input.json', { title: 'Input' })
			]),
			schema: v.object({ title: v.string() })
		});
	}

	it('arranges two collections with a base prefix and a link', async () => {
		const docs = docsFixture();
		const api = apiFixture();
		const site = mint_site(
			outline([
				{ label: 'Guides', items: docs },
				{ label: 'API', items: api, base: 'api', collapsed: true },
				{ label: 'GitHub', href: 'https://example.com' }
			])
		);
		const tree = await site.nav({ base: '/d' });
		const labels = tree.map((n) =>
			n.kind === 'group' ? n.label : n.kind === 'link' ? `link:${n.label}` : n.slug
		);
		expect(labels).toEqual(['Guides', 'API', 'link:GitHub']);

		const apiGroup = tree.find((n): n is NavGroup => n.kind === 'group' && n.label === 'API')!;
		const apiLeaf = leaves(apiGroup)[0];
		expect(apiLeaf.slug).toBe('api/button');
		expect(apiLeaf.href).toBe('/d/api/button');

		// address resolves across collections
		expect(await site.page('api/input').then((v) => v?.entry.data.title)).toBe('Input');
	});

	it('pick() places explicit ids in order; a bare remainder mops up the rest', async () => {
		const docs = docsFixture();
		const site = mint_site(
			outline([
				{ label: 'Highlights', items: pick(docs, 'regions/held', 'start/install') }, // explicit order
				docs // remainder
			])
		);
		const tree = await site.nav();
		const hi = tree.find((n): n is NavGroup => n.kind === 'group' && n.label === 'Highlights')!;
		expect(leaves(hi).map((l) => l.slug)).toEqual(['regions/held', 'start/install']);
		// remainder no longer includes the two picked pages
		const addresses = await site.entries();
		expect(addresses.filter((a) => a.slug === 'start/install')).toHaveLength(1); // placed once
	});

	it('glob pick expands in convention order', async () => {
		const docs = docsFixture();
		const site = mint_site(outline([{ label: 'Regions', items: pick(docs, 'regions/**') }, docs]));
		const tree = await site.nav();
		const rg = tree.find((n): n is NavGroup => n.kind === 'group' && n.label === 'Regions')!;
		expect(leaves(rg).map((l) => l.slug)).toEqual(['regions/unified', 'regions/held']);
	});
});

describe('outline — build-time safety', () => {
	it('errors on orphan entries (fully manual, leftover)', async () => {
		const docs = docsFixture();
		const site = mint_site(outline([{ label: 'Only start', items: pick(docs, 'start/install') }]));
		await expect(site.nav()).rejects.toThrow(/unplaced entr/);
	});

	it('errors on an unknown pick id', async () => {
		const docs = docsFixture();
		const site = mint_site(outline([{ label: 'X', items: pick(docs, 'does/not-exist') }, docs]));
		await expect(site.nav()).rejects.toThrow(/not found/);
	});

	it('errors on a slug collision across collections', async () => {
		const a = content({
			loader: fromArray([page('dup', 'a/dup.json', { title: 'A' })]),
			schema: v.object({ title: v.string() })
		});
		const b = content({
			loader: fromArray([page('dup', 'b/dup.json', { title: 'B' })]),
			schema: v.object({ title: v.string() })
		});
		const site = mint_site(outline([a, b])); // both mint slug 'dup'
		await expect(site.nav()).rejects.toThrow(/slug collision/);
	});

	it('errors on a glob pick that matches nothing', async () => {
		const docs = docsFixture();
		const site = mint_site(outline([{ label: 'X', items: pick(docs, 'nothing/**') }, docs]));
		await expect(site.nav()).rejects.toThrow(/pick pattern 'nothing\/\*\*' matched nothing/);
	});
});

describe('outline — placement and addresses', () => {
	const tiny = (
		entries: SourceEntry<Meta>[],
		filter?: (e: { data: { draft?: boolean } }, ctx: Record<string, unknown>) => boolean
	) =>
		content({
			loader: fromArray(entries),
			schema: v.object({
				title: v.string(),
				draft: v.optional(v.boolean(), false),
				redirect_from: v.optional(v.array(v.string()), [])
			}),
			...(filter ? { filter } : {})
		});

	it('one weave per read context: readers at once share it, a later reader keeps it', async () => {
		const docs = tiny([page('p', 'x/00-p.json', { title: 'P' })]);
		const refs = docs.refs.bind(docs);
		await refs(); // loaded first: a first load moves the collection's version, and the outline weaves again
		let reads = 0;
		docs.refs = (ctx) => {
			reads++;
			return refs(ctx);
		};
		const ol = outline(docs);
		await Promise.all([ol.addresses(), ol.tree(), ol.addresses({})]);
		await ol.addresses();
		expect(reads).toBe(1);
		await ol.addresses({ preview: true });
		expect(reads).toBe(2);
	});

	it('an entry an earlier item placed is skipped by a later pick, not placed twice', async () => {
		const docs = docsFixture();
		const ol = outline([
			{ label: 'First', items: pick(docs, 'start/install') },
			{ label: 'All start', items: pick(docs, 'start/*') },
			docs
		]);
		expect((await ol.addresses()).filter((a) => a === 'start/install')).toHaveLength(1);
	});

	it('a link keeps its own href under any mount base', async () => {
		const tree = await outline([{ label: 'Home', href: '/home' }]).tree('/docs');
		expect(tree).toEqual([{ kind: 'link', label: 'Home', href: '/home' }]);
	});

	it("a nested group without a `slug` takes the enclosing group's address policy", async () => {
		const docs = tiny([page('a/b', 'x/00-a/00-b.json', { title: 'B' })]);
		const ol = outline([
			{
				label: 'Outer',
				slug: (id) => id.split('/').pop()!,
				items: [{ label: 'Inner', items: docs }]
			}
		]);
		expect(await ol.addresses()).toEqual(['b']);
	});

	it('a group base with stray slashes still makes a clean slug', async () => {
		const docs = tiny([page('p', 'x/00-p.json', { title: 'P' })]);
		const ol = outline([{ label: 'G', base: 'guide/', items: docs }]);
		expect(await ol.addresses()).toEqual(['guide/p']);
	});

	it('a directory with its own page leads its group with that page', async () => {
		const docs = tiny([
			page('guide', 'x/00-guide.json', { title: 'Guide' }),
			page('guide/one', 'x/00-guide/00-one.json', { title: 'One' })
		]);
		const tree = await outline(docs).tree();
		const g = groups(tree)[0];
		expect(g.items.map((n) => (n.kind === 'leaf' ? n.slug : n.kind))).toEqual([
			'guide',
			'guide/one'
		]);
	});

	it('siblings follow their order; with no order they go by id', async () => {
		const docs = tiny([
			{ id: 'b', filePath: 'b.json', order: [0], data: { title: 'B' }, meta: { headings: [] } },
			{ id: 'a', filePath: 'a.json', order: [1], data: { title: 'A' }, meta: { headings: [] } },
			{ id: 'd', filePath: 'd.json', data: { title: 'D' }, meta: { headings: [] } },
			{ id: 'c', filePath: 'c.json', data: { title: 'C' }, meta: { headings: [] } }
		]);
		expect(await outline(docs).addresses()).toEqual(['b', 'a', 'c', 'd']);
	});

	it("an entry's old address joins its group's base, like its own slug", async () => {
		const docs = tiny([page('p', 'x/00-p.json', { title: 'P', redirect_from: ['old'] })]);
		const ol = outline([{ label: 'G', base: 'guide', items: docs }]);
		expect(await ol.alias('guide/old')).toBe('guide/p');
	});

	it('the read context reaches the collection filter: a draft is placed only under preview', async () => {
		const docs = tiny(
			[
				page('p', 'x/00-p.json', { title: 'P' }),
				page('d', 'x/01-d.json', { title: 'D', draft: true })
			],
			(e, ctx) => !e.data.draft || ctx.preview === true
		);
		const ol = outline(docs);
		expect(await ol.addresses()).toEqual(['p']);
		expect(await ol.addresses({ preview: true })).toEqual(['p', 'd']);
	});
});

describe('emissions', () => {
	const event = (path: string) => ({ url: new URL(`https://ogygia.dev${path}`) });

	it('sitemap lists every leaf as an absolute URL', async () => {
		const site = mint_site(docsFixture());
		const res = await site.emit.sitemap({ base: '/docs' })(event('/sitemap.xml'));
		const xml = await res.text();
		expect(res.headers.get('content-type')).toBe('application/xml');
		expect(xml).toContain('<loc>https://ogygia.dev/docs/start/install</loc>');
		expect(xml).toContain('<loc>https://ogygia.dev/docs/data-state/stores</loc>');
		expect((xml.match(/<loc>/g) ?? []).length).toBe(5); // every leaf, once
	});

	it('sitemap honors an explicit origin (for prerendered output)', async () => {
		const site = mint_site(docsFixture());
		const xml = await site.emit
			.sitemap({ base: '/docs', origin: 'https://prod.example' })(event('/sitemap.xml'))
			.then((r) => r.text());
		expect(xml).toContain('<loc>https://prod.example/docs/start/install</loc>');
	});

	it('llms.txt is an llmstxt.org index grouped by section', async () => {
		const site = mint_site(docsFixture());
		const txt = await site.emit
			.llms({ base: '/docs', title: 'Ogygia', description: 'SSR islands.' })(event('/llms.txt'))
			.then((r) => r.text());
		expect(txt.startsWith('# Ogygia\n')).toBe(true);
		expect(txt).toContain('> SSR islands.');
		expect(txt).toContain('## Start');
		expect(txt).toContain('- [Install](https://ogygia.dev/docs/start/install)');
		expect(txt).toContain('## Data State'); // no meta collection in this fixture → title-cased
	});

	it('llms.txt renders top-level links under Pages and titles+summaries', async () => {
		const api = content({
			loader: fromArray([page('button', 'api/00-button.json', { title: 'Button' })]),
			schema: v.object({ title: v.string() })
		});
		const site = mint_site(
			outline([
				{ label: 'API', items: api },
				{ label: 'GitHub', href: 'https://example.com' }
			])
		);
		const txt = await site.emit
			.llms({})(event('/llms.txt'))
			.then((r) => r.text());
		expect(txt).toContain('## Pages');
		expect(txt).toContain('- [GitHub](https://example.com)');
		expect(txt).toContain('## API');
	});
});

describe('emissions — raw markdown (from entry.source)', () => {
	// A collection whose entries carry their own lazy `source` — exactly what the markdown compiler
	// injects. One entry has no source (a data-only page); it must not be emitted or prerendered.
	const sourced = () =>
		content({
			loader: fromArray([
				{
					id: 'start/install',
					filePath: 'content/docs/00-start/00-install/+doc.svx',
					data: { title: 'Install' },
					meta: { headings: [] },
					source: async () => dedent`
						---
						title: Install
						---

						# Install

						Run the installer.
					`
				},
				{
					id: 'data-state/stores',
					filePath: 'content/docs/02-data-state/00-stores/+doc.svx',
					data: { title: 'Stores' },
					meta: { headings: [] }
				} // no source
			]),
			schema: docSchema
		});

	it('serves entry.source(), frontmatter stripped by default', async () => {
		const emit = mint_site(sourced()).emit.raw();
		const res = await emit.GET({ params: { slug: 'start/install' } });
		expect(res.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
		expect(await res.text()).toBe(dedent`
			# Install

			Run the installer.
		`);
	});

	it('keeps frontmatter when asked', async () => {
		const emit = mint_site(sourced()).emit.raw({ frontmatter: 'keep' });
		expect(await emit.GET({ params: { slug: 'start/install' } }).then((r) => r.text())).toMatch(
			/^---\ntitle: Install/
		);
	});

	it('entries() lists only slugs whose entry has source; unknown or source-less → 404', async () => {
		const emit = mint_site(sourced()).emit.raw();
		expect((await emit.entries()).map((e) => e.slug)).toEqual(['start/install']);
		expect((await emit.GET({ params: { slug: 'data-state/stores' } })).status).toBe(404); // no source
		expect((await emit.GET({ params: { slug: 'nope' } })).status).toBe(404);
	});
});

describe('redirect history (redirect_from)', () => {
	const redirected_docs = () =>
		content({
			loader: fromArray([
				page('start/install', 'content/docs/00-start/00-install/+doc.svx', {
					title: 'Install',
					redirect_from: ['start/setup', 'installation']
				}),
				page('regions/held', 'content/docs/01-regions/00-held/+doc.svx', { title: 'Held' })
			]),
			schema: v.object({ title: v.string(), redirect_from: v.optional(v.array(v.string()), []) })
		});

	it('aliases resolve to their canonical slug; entries() includes them', async () => {
		const site = mint_site(redirected_docs());
		expect(await site.outline.alias('start/setup')).toBe('start/install');
		expect(await site.outline.alias('installation')).toBe('start/install');
		const slugs = (await site.entries()).map((e) => e.slug);
		expect(slugs).toContain('start/install');
		expect(slugs).toContain('start/setup'); // alias prerenders → baked redirect
	});

	it('load 308s an alias to the canonical URL (base by subtraction)', async () => {
		const site = mint_site(redirected_docs());
		const event = {
			params: { slug: 'start/setup' },
			url: new URL('https://x.dev/docs/start/setup')
		};
		const thrown = await site.load(event).then(
			() => null,
			(e: unknown) => e as { status?: number; location?: string }
		);
		expect(thrown?.status).toBe(308);
		expect(thrown?.location).toBe('/docs/start/install');
	});

	it('an alias shadowing a live page is a build error', async () => {
		const bad = content({
			loader: fromArray([
				page('a', 'x/00-a/+doc.svx', { title: 'A', redirect_from: ['b'] }),
				page('b', 'x/01-b/+doc.svx', { title: 'B' })
			]),
			schema: v.object({ title: v.string(), redirect_from: v.optional(v.array(v.string()), []) })
		});
		await expect(mint_site(bad).nav()).rejects.toThrow(/shadows a live page/);
	});

	it('two entries claiming one old address is a build error', async () => {
		const bad = content({
			loader: fromArray([
				page('a', 'x/00-a/+doc.svx', { title: 'A', redirect_from: ['old'] }),
				page('b', 'x/01-b/+doc.svx', { title: 'B', redirect_from: ['old'] })
			]),
			schema: v.object({ title: v.string(), redirect_from: v.optional(v.array(v.string()), []) })
		});
		await expect(mint_site(bad).nav()).rejects.toThrow(/claimed by both/);
	});
});

describe('link audit', () => {
	type L = { href: string; text: string; line?: number };
	const linked = (links_by_id: Record<string, L[]>, extra?: { redirect_from?: string[] }) =>
		content({
			loader: fromArray([
				page(
					'start/install',
					'content/docs/00-start/00-install/+doc.svx',
					{ title: 'Install', ...extra },
					[{ depth: 2, id: 'setup', text: 'Setup' }]
				),
				{
					id: 'guide',
					filePath: 'content/docs/01-x/01-guide/+doc.svx',
					data: { title: 'Guide' },
					meta: { headings: [], links: links_by_id['guide'] ?? [] } as unknown as Meta
				}
			]),
			schema: v.object({ title: v.string(), redirect_from: v.optional(v.array(v.string()), []) })
		});

	it('links() check flags a missing page and a missing anchor; skips external + out-of-mount', async () => {
		const site = mint_site(
			linked({
				guide: [
					{ href: '/docs/start/install', text: 'ok' },
					{ href: '/docs/start/install#setup', text: 'ok anchor' },
					{ href: '/docs/start/install#nope', text: 'bad anchor', line: 12 },
					{ href: '/docs/gone/page', text: 'dead', line: 3 },
					{ href: 'https://example.com/x', text: 'external' },
					{ href: '/demo/other', text: 'outside mount' }
				]
			}),
			{ checks: [links()] }
		);
		const findings = await site.check({ base: '/docs' });
		expect(
			findings.map((f) => ({ slug: f.slug, severity: f.severity, message: f.message }))
		).toEqual([
			{
				slug: 'guide',
				severity: 'error',
				message: `'/docs/start/install#nope': missing anchor #nope — link text "bad anchor"`
			},
			{
				slug: 'guide',
				severity: 'error',
				message: `'/docs/gone/page': missing page — link text "dead"`
			}
		]);
	});

	it('a link through redirect history is a warn (stale), not an error', async () => {
		const site = mint_site(
			linked(
				{ guide: [{ href: '/docs/start/old-name', text: 'stale' }] },
				{ redirect_from: ['start/old-name'] }
			),
			{ checks: [links()] }
		);
		const findings = await site.check({ base: '/docs' });
		expect(findings.map((f) => ({ severity: f.severity, message: f.message }))).toEqual([
			{
				severity: 'warn',
				message: `'/docs/start/old-name' works via redirect_from → update to /docs/start/install`
			}
		]);
	});

	it('checks in load throw on an error finding (build/dev failure)', async () => {
		const site = mint_site(linked({ guide: [{ href: '/docs/gone', text: 'dead' }] }), {
			checks: [links()]
		});
		const event = { params: { slug: 'guide' }, url: new URL('https://x.dev/docs/guide') };
		await expect(site.load(event)).rejects.toThrow(/check failure.*'guide'/s);
	});

	it('checks in load pass a clean page; self-anchor resolves against own headings', async () => {
		const clean = content({
			loader: fromArray([
				{
					id: 'solo',
					filePath: 'content/docs/00-a/00-solo/+doc.svx',
					data: { title: 'Solo' },
					meta: {
						headings: [{ depth: 2, id: 'here', text: 'Here' }],
						links: [{ href: '#here', text: 'self' }]
					} as unknown as Meta
				}
			]),
			schema: v.object({ title: v.string() })
		});
		const site = mint_site(clean, { checks: [links()] });
		await expect(
			site.load({ params: { slug: 'solo' }, url: new URL('https://x.dev/docs/solo') })
		).resolves.toBeUndefined();
	});
});

describe('search — projection', () => {
	it('strip_prose removes frontmatter, code, tags, markdown syntax', () => {
		const src = `${dedent`
				---
				title: X
				---

				<script>let a=1;</script>

				# Heading

				Some **bold** and \`code\` and [a link](/x).

				\`\`\`ts
				const y = 2;
				\`\`\`
			`}\n`;
		expect(strip_prose(src)).toBe('Heading Some bold and code and a link.');
	});

	// tags are cut where the browser cuts them (#1370): a `<` that opens no tag is a word's, a `>` in
	// a quoted value stays inside its tag, a script's text is not prose, inline code is literal text
	it('strip_prose keeps the words the browser shows, whatever the tags hold', () => {
		expect(strip_prose('a < b and c > d')).toBe('a < b and c d');
		expect(strip_prose('<a title="x>y" data-q=\'"\'>go</a> on')).toBe('go on');
		expect(strip_prose('<p>one</p><script>if (a < b) x()</script><style>p{}</style>two')).toBe(
			'one two'
		);
		expect(strip_prose('use `<script>` here. More text.')).toBe('use script here. More text.');
		expect(strip_prose('<!-- a <b>note</b> --> kept')).toBe('kept');
	});

	it('split_sections chunks by heading, aligned to collected headings', () => {
		const source = dedent`
				# Install

				Lead text.

				## Setup

				Run the installer.

				## Usage

				Use it well.
			`;
		const headings = [
			{ depth: 2 as const, id: 'setup', text: 'Setup' },
			{ depth: 2 as const, id: 'usage', text: 'Usage' }
		];
		const chunks = split_sections(source, headings);
		expect(chunks.map((c) => c.heading?.id ?? null)).toEqual([null, 'setup', 'usage']);
		expect(chunks[1].text).toContain('Run the installer');
	});

	it('a `##` line inside a code fence starts no section: every later section keeps its own anchor', () => {
		const source = dedent`
				# Emit

				Lead text.

				## Raw

				The raw sample:

				\`\`\`md title=llms.txt
				## Getting started
				fenced words
				\`\`\`

				~~~
				## Tilde fenced
				~~~

				## Rss

				Feed text.

				## Limits

				Limit text.
			`;
		const headings = [
			{ depth: 2 as const, id: 'raw', text: 'Raw' },
			{ depth: 2 as const, id: 'rss', text: 'Rss' },
			{ depth: 2 as const, id: 'limits', text: 'Limits' }
		];
		const chunks = split_sections(source, headings);
		expect(chunks.map((c) => [c.heading?.id ?? null, c.text])).toEqual([
			[null, 'Emit Lead text.'],
			['raw', 'The raw sample:'],
			['rss', 'Feed text.'],
			['limits', 'Limit text.']
		]);
	});

	it('a heading at a depth the collector skips stays in its section: later sections keep their anchors', () => {
		// `markdown.headings: { maxDepth: 2 }` collects only the `##` headings
		const source = dedent`
				Lead text.

				## Setup

				Setup text.

				### Detail

				Detail text.

				## Usage

				Usage text.
			`;
		const headings = [
			{ depth: 2 as const, id: 'setup', text: 'Setup' },
			{ depth: 2 as const, id: 'usage', text: 'Usage' }
		];
		const chunks = split_sections(source, headings);
		expect(chunks.map((c) => [c.heading?.id ?? null, c.text])).toEqual([
			[null, 'Lead text.'],
			['setup', 'Setup text. Detail Detail text.'],
			['usage', 'Usage text.']
		]);
	});

	it('a heading the collector found but the lines do not show is skipped, and the next one still pairs by its text', () => {
		// a heading in a blockquote is collected, yet its line starts with `>`
		const source = dedent`
				Lead text.

				> ## Quoted

				## Usage

				Usage text.
			`;
		const headings = [
			{ depth: 2 as const, id: 'quoted', text: 'Quoted' },
			{ depth: 2 as const, id: 'usage', text: 'Usage' }
		];
		const chunks = split_sections(source, headings);
		expect(chunks.at(-1)).toEqual({ heading: headings[1], text: 'Usage text.' });
	});

	it('build_docs makes one document per section, with slug + anchor', async () => {
		const site = mint_site(searchable());
		const docs = await build_docs(site.outline);
		const install = docs.filter((d) => d.slug === 'start/install');
		expect(install.map((d) => d.anchor)).toEqual(['', 'setup']); // lead + one heading chunk
		expect(install.find((d) => d.anchor === 'setup')?.id).toBe('start/install#setup');
		expect(docs.find((d) => d.slug === 'regions/held')?.heading).toBe('');
	});

	it('a page with two heading-less sections is one document holding both, never two with one id', async () => {
		// `## Extra` is a heading in the source the collected headings do not list: its section has none
		const site = mint_site(
			content({
				loader: fromArray([
					{
						id: 'start/odd',
						filePath: 'content/docs/00-start/00-odd/+doc.svx',
						data: { title: 'Odd' },
						meta: { headings: [] },
						source: async () => dedent`
							# Odd

							Lead text.

							## Extra

							More text.
						`
					}
				]),
				schema: docSchema
			})
		);
		const docs = await build_docs(site.outline);
		expect(docs.map((d) => d.id)).toEqual(['start/odd']);
		expect(docs[0].text).toContain('Lead text');
		expect(docs[0].text).toContain('More text');
	});
});

describe('search — engine + brain (Orama)', () => {
	it("orama's insert answers at once for the engine's schema, so a build's index is whole before its first query", async () => {
		const { create, insert } = await import('@orama/orama');
		const db = create({
			schema: { title: 'string', heading: 'string', text: 'string', section: 'string' }
		});
		const id = insert(db, { id: '0', title: 't', heading: '', text: 'x', section: 's' });
		expect(id).toBe('0');
	});

	it('orama_engine indexes docs and ranks a term match', async () => {
		const engine = orama_engine();
		await engine.init?.();
		const index = await engine.build([
			{
				id: 'a',
				slug: 'a',
				anchor: '',
				title: 'Install',
				section: 'Start',
				heading: '',
				text: 'run the installer with npm'
			},
			{
				id: 'b',
				slug: 'b',
				anchor: '',
				title: 'Regions',
				section: 'Core',
				heading: '',
				text: 'server chosen islands'
			}
		]);
		const hits = await index.query('installer', { limit: 5, base: '/docs' });
		expect(hits[0].slug).toBe('a');
		expect(hits[0].href).toBe('/docs/a');
	});

	it('orama_engine: a page whose title is the query answers first even when the engine ranks its section above it', async () => {
		const doc = (anchor: string, heading: string, text: string, title = 'Snippets') => ({
			id: anchor ? `snippets#${anchor}` : 'snippets',
			slug: title.toLowerCase(),
			anchor,
			title,
			section: 'Start',
			heading,
			text
		});
		const index = await orama_engine().build([
			doc('', '', 'A short intro to the page.'),
			doc('usage', 'Usage', 'Pass a snippet to the region.'),
			doc('', 'Props', 'A region takes props.', 'Regions'),
			doc('', 'Inside', 'A lake holds markup.', 'Lakes')
		]);
		// the section scores higher in the engine; only a wider fetch lets rerank see the page
		expect((await index.query('snippet', { limit: 2, base: '' })).map((h) => h.href)).toEqual([
			'/snippets',
			'/snippets#usage'
		]);
		expect((await index.query('snippet', { limit: 1, base: '' })).map((h) => h.href)).toEqual([
			'/snippets'
		]);
	});

	it('orama_engine builds and finds two documents that share an id', async () => {
		const engine = orama_engine();
		const doc = (text: string) => ({
			id: 'same',
			slug: 'same',
			anchor: '',
			title: 'Same',
			section: 'Start',
			heading: '',
			text
		});
		const index = await engine.build([doc('alpha words'), doc('beta words')]);
		expect(await index.query('alpha', { limit: 5, base: '' })).toHaveLength(1);
		expect(await index.query('beta', { limit: 5, base: '' })).toHaveLength(1);
	});

	it('rerank: a hit whose title carries the query outranks a higher-scored body match', () => {
		const hit = (title: string, href: string, score: number) => ({
			href,
			slug: href,
			title,
			section: 'S',
			heading: '',
			excerpt: '',
			score
		});
		const ranked = rerank(
			[hit('Other', '/other', 3), hit('Snippets', '/snippets#use', 1)],
			'snippet'
		);
		expect(ranked.map((h) => h.title)).toEqual(['Snippets', 'Other']);
	});

	it('rerank: of two hits whose title carries the query, the page itself outranks its section', () => {
		const hit = (href: string, score: number) => ({
			href,
			slug: 'snippets',
			title: 'Snippets',
			section: 'S',
			heading: '',
			excerpt: '',
			score
		});
		const ranked = rerank([hit('/snippets#more', 1.2), hit('/snippets', 1)], 'snippet');
		expect(ranked.map((h) => h.href)).toEqual(['/snippets', '/snippets#more']);
	});

	it('site.search() returns ranked hits with mount-based hrefs; scoping pre-filters', async () => {
		const site = mint_site(searchable());
		const hits = await site.search('installer', { base: '/docs' });
		expect(hits[0].slug).toBe('start/install');
		expect(hits[0].href).toBe('/docs/start/install#setup'); // the section that holds "installer"

		// Add a second collection lacking the term; scoping to it yields nothing (pre-filter).
		const guides = searchable();
		const other = content({
			loader: fromArray([
				{
					id: 'z',
					filePath: 'other/00-z/+doc.svx',
					data: { title: 'Z' },
					meta: { headings: [] },
					source: async () => dedent`
						# Z

						nothing here
					`
				}
			]),
			schema: docSchema
		});
		const scoped = mint_site(
			outline([
				{ label: 'Guides', items: guides, base: 'g' },
				{ label: 'Other', items: other, base: 'o' }
			])
		);
		expect((await scoped.search('installer', { in: [other] })).length).toBe(0);
		expect((await scoped.search('installer', { in: [guides] })).length).toBeGreaterThan(0);
	});

	it('site.emit.search() serializes the section documents', async () => {
		const site = mint_site(searchable());
		const res = await site.emit.search()({ url: new URL('https://x.dev/search.json') });
		const docs = (await res.json()) as Array<{ slug: string }>;
		expect(res.headers.get('content-type')).toBe('application/json');
		expect(docs.some((d) => d.slug === 'start/install')).toBe(true);
	});
});

describe('mountBase', () => {
	it('subtracts the slug from the pathname', () => {
		expect(mountBase({ pathname: '/docs/start/install' }, 'start/install')).toBe('/docs');
		expect(mountBase({ pathname: '/start/install' }, 'start/install')).toBe('');
		expect(mountBase({ pathname: '/docs' }, '')).toBe('/docs');
	});
});

describe('rehypeOverrides (element → slot rewrite)', () => {
	it('rewrites configured tags to the slot with a `tag` prop; leaves others alone', () => {
		const tree = {
			type: 'root',
			children: [
				{
					type: 'element',
					tagName: 'a',
					properties: { href: '/x' },
					children: [{ type: 'text', value: 'link' }]
				},
				{
					type: 'element',
					tagName: 'p',
					properties: {},
					children: [
						{ type: 'element', tagName: 'img', properties: { src: '/i.png' }, children: [] }
					]
				}
			]
		};
		rehypeOverrides(['a', 'img'])(tree);
		const a = tree.children[0] as { tagName: string; properties: Record<string, unknown> };
		const img = (
			tree.children[1] as { children: { tagName: string; properties: Record<string, unknown> }[] }
		).children[0];
		expect(a.tagName).toBe(SLOT_TAG);
		expect(a.properties).toEqual({ href: '/x', tag: 'a' });
		expect(img.tagName).toBe(SLOT_TAG);
		expect(img.properties).toEqual({ src: '/i.png', tag: 'img' });
		expect((tree.children[1] as { tagName: string }).tagName).toBe('p'); // untouched
	});
});

describe('remarkLinks collector', () => {
	it('collects every markdown link with text and line into fm.links', () => {
		const tree = {
			type: 'root',
			children: [
				{
					type: 'paragraph',
					children: [
						{
							type: 'link',
							url: '/docs/a',
							position: { start: { line: 4 } },
							children: [{ type: 'text', value: 'A page' }]
						},
						{
							type: 'link',
							url: 'https://x.dev',
							children: [{ type: 'inlineCode', value: 'code' }]
						}
					]
				}
			]
		};
		const file = { data: {} as Record<string, unknown> };
		remarkLinks()(tree, file);
		expect((file.data.fm as { links: unknown }).links).toEqual([
			{ href: '/docs/a', text: 'A page', line: 4 },
			{ href: 'https://x.dev', text: 'code' }
		]);
	});
});

describe('build_rss', () => {
	it('emits sorted RSS 2.0 with absolutized links', async () => {
		const { build_rss } = await import('../src/site/emit.ts');
		const xml = build_rss('https://example.dev', {
			title: 'Feed <T>',
			description: 'desc',
			base: '/blog',
			items: [
				{ href: '/blog/old', title: 'Old', date: '2020-01-01' },
				{ href: '/blog/new', title: 'New & shiny', description: 'd', date: '2026-08-13' }
			]
		});
		expect(xml).toContain('<title>Feed &lt;T&gt;</title>');
		expect(xml).toContain('<link>https://example.dev/blog</link>');
		expect(xml.indexOf('New &amp; shiny')).toBeLessThan(xml.indexOf('>Old<'));
		expect(xml).toContain('<guid isPermaLink="true">https://example.dev/blog/new</guid>');
		expect(xml).toContain('<pubDate>Thu, 13 Aug 2026 00:00:00 GMT</pubDate>');
	});
});
