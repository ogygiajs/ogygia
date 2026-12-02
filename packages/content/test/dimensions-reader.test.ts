// On a dimensions() site every link, redirect and tree a page shows stays in the reader's
// coordinate: the version and language of the page asking (#2286, #2284).
import { createRawSnippet } from 'svelte';
import { render } from 'svelte/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as v from 'valibot';
import { content } from '../src/index.ts';
import type { Heading, Source, SourceEntry } from '../src/index.ts';
import { site } from '../src/site/site.ts';
import { dimensions } from '../src/site/dimensions.ts';
import { links } from '../src/site/checks.ts';
import Link from '../src/site/components/Link.svelte';
import type { NavGroup, NavLeaf, NavTree } from '../src/site/types.ts';

type Meta = { headings: Heading[]; links?: Array<{ href: string; text?: string }> };

function fromArray(entries: SourceEntry<Meta>[]): Source<Meta> {
	const map = new Map(entries.map((e) => [e.id, e]));
	return { get: async (id) => map.get(id) ?? null, refs: async () => entries.slice() };
}

const schema = v.object({
	title: v.string(),
	related: v.optional(v.array(v.string()), []),
	redirect_from: v.optional(v.string()),
	draft: v.optional(v.boolean(), false)
});

const page = (
	id: string,
	n: number,
	data: Record<string, unknown>,
	meta: Partial<Meta> = {}
): SourceEntry<Meta> => ({
	id,
	filePath: `docs/00-guide/0${n}-${id.split('/').pop()}/+doc.svx`,
	order: [0, n],
	data,
	meta: { headings: [], ...meta }
});

const collection = (entries: SourceEntry<Meta>[]) =>
	content({
		loader: fromArray(entries),
		schema,
		relations: (self) => ({ related: self }),
		filter: (e, ctx) => !e.data.draft || ctx.preview === true
	});

const leaves = (tree: NavTree): NavLeaf[] =>
	tree.flatMap((n) =>
		n.kind === 'leaf' ? [n] : n.kind === 'group' ? leaves((n as NavGroup).items) : []
	);

afterEach(() => {
	vi.restoreAllMocks();
});

describe('related links stay in the reader’s coordinate', () => {
	it('a page in each version links to the related page of its own version', async () => {
		const shared = collection([
			page('guide/a', 0, { title: 'A', related: ['guide/b'] }),
			page('guide/b', 1, { title: 'B' })
		]);
		const s = site({
			outline: dimensions({
				axes: { version: { values: ['v1', 'v2'], default: 'v2' } },
				resolve: () => shared
			}),
			prevNext: 'graph'
		});
		expect((await s.page('v1/guide/a'))?.trail.related.map((r) => r.slug)).toEqual(['v1/guide/b']);
		expect((await s.page('guide/a'))?.trail.related.map((r) => r.href)).toEqual(['/guide/b']);
	});

	it('a fallback page links to the related page in the reader’s language', async () => {
		const en = collection([
			page('guide/a', 0, { title: 'A en' }),
			page('guide/c', 1, { title: 'C en', related: ['guide/a'] })
		]);
		const fr = collection([page('guide/a', 0, { title: 'A fr' })]);
		const s = site({
			outline: dimensions({
				axes: { locale: { values: ['en', 'fr'], default: 'en', fallback: true } },
				resolve: ({ locale }) => (locale === 'fr' ? fr : en)
			}),
			prevNext: 'graph'
		});
		const view = await s.page('fr/guide/c');
		expect(view?.trail.related.map((r) => r.href)).toEqual(['/fr/guide/a']);
		expect(view?.trail.suggested.map((r) => r.href)).toEqual(['/fr/guide/a']);
	});
});

const SHELL = Symbol.for('ogygia.content.shell');
const READER = Symbol.for('ogygia.content.reader');

describe('a bare prose link stays in the reader’s coordinate', () => {
	it('resolves under the language of the page it sits on', async () => {
		const en = collection([page('guide/a', 0, { title: 'A' }), page('guide/b', 1, { title: 'B' })]);
		const fr = collection([page('guide/a', 0, { title: 'A' }), page('guide/b', 1, { title: 'B' })]);
		const s = site({
			outline: dimensions({
				axes: { locale: { values: ['en', 'fr'], default: 'en' } },
				resolve: ({ locale }) => (locale === 'fr' ? fr : en)
			})
		});
		const children = createRawSnippet(() => ({ render: () => '<span>x</span>' }));
		const context = new Map<unknown, unknown>([
			[SHELL, { site: s, base: '/docs' }],
			[READER, { slug: 'fr/guide/a' }]
		]);
		const { body } = await render(Link, { props: { href: 'guide/b#x', children }, context });
		expect(body.match(/<a href="([^"]*)"/)?.[1]).toBe('/docs/fr/guide/b#x');
	});

	it('a bare link that names a coordinate goes to that coordinate', async () => {
		const en = collection([page('guide/a', 0, { title: 'A' })]);
		const fr = collection([page('guide/b', 1, { title: 'B' })]);
		const s = site({
			outline: dimensions({
				axes: { locale: { values: ['en', 'fr'], default: 'en' } },
				resolve: ({ locale }) => (locale === 'fr' ? fr : en)
			})
		});
		const children = createRawSnippet(() => ({ render: () => '<span>x</span>' }));
		const context = new Map<unknown, unknown>([
			[SHELL, { site: s, base: '/docs' }],
			[READER, { slug: 'guide/a' }]
		]);
		const { body } = await render(Link, { props: { href: 'fr/guide/b', children }, context });
		expect(body.match(/<a href="([^"]*)"/)?.[1]).toBe('/docs/fr/guide/b');
	});
});

describe('a dimensions outline keeps the Outline.tree contract', () => {
	it('tree(base, ctx) reads the default coordinate in that read context', async () => {
		const en = collection([
			page('guide/a', 0, { title: 'A' }),
			page('guide/d', 1, { title: 'Draft', draft: true })
		]);
		const d = dimensions({
			axes: { locale: { values: ['en', 'fr'], default: 'en' } },
			resolve: () => en
		});
		const generic: { tree(base?: string, ctx?: Record<string, unknown>): Promise<NavTree> } = d;
		expect(leaves(await generic.tree('/docs', { preview: true })).map((l) => l.href)).toEqual([
			'/docs/guide/a',
			'/docs/guide/d'
		]);
	});
});

const fallback_site = () => {
	const en = collection([
		page('guide/a', 0, { title: 'A en' }),
		page('guide/b', 1, { title: 'B en' }),
		page('guide/c', 2, { title: 'C en', redirect_from: 'guide/old' }),
		page('guide/d', 3, { title: 'D en' })
	]);
	const fr = collection([
		page('guide/a', 0, { title: 'A fr' }, { links: [{ href: '/fr/guide/old', text: 'old' }] }),
		page('guide/b', 1, { title: 'B fr' }),
		page('guide/d', 3, { title: 'D fr', draft: true })
	]);
	return site({
		outline: dimensions({
			axes: { locale: { values: ['en', 'fr'], default: 'en', fallback: true } },
			resolve: ({ locale }) => (locale === 'fr' ? fr : en)
		}),
		checks: [links()]
	});
};

const status = (p: Promise<unknown>) =>
	p.then(
		() => ({ status: 200, location: '' }),
		(e: { status?: number; location?: string }) => ({
			status: e.status ?? 500,
			location: e.location ?? ''
		})
	);

describe('an old address follows fallback', () => {
	it('an old address of a fallback page redirects in the reader’s language', async () => {
		const s = fallback_site();
		expect(
			await status(
				s.load({ params: { slug: 'fr/guide/old' }, url: new URL('https://x.dev/fr/guide/old') })
			)
		).toEqual({ status: 308, location: '/fr/guide/c' });
	});

	it('entries() lists the old address in every language the page falls back into', async () => {
		const slugs = (await fallback_site().entries()).map((e) => e.slug);
		expect(slugs).toContain('guide/old');
		expect(slugs).toContain('fr/guide/old');
	});

	it('links() reports a link to that old address as redirected, not missing', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const findings = await fallback_site().check();
		expect(findings.map((f) => f.message)).toEqual([
			"'/fr/guide/old' works via redirect_from → update to /fr/guide/c"
		]);
	});
});

describe('a fallback page belongs to its coordinate', () => {
	it('shows in its coordinate’s sidebar, in the place the default coordinate gives it', async () => {
		const tree = await fallback_site().nav({ slug: 'fr/guide/a' });
		expect(leaves(tree).map((l) => [l.title, l.href])).toEqual([
			['A fr', '/fr/guide/a'],
			['B fr', '/fr/guide/b'],
			['C en', '/fr/guide/c'],
			['D en', '/fr/guide/d']
		]);
	});

	it('joins its own group in its coordinate, or brings its group when the coordinate has none', async () => {
		const en = collection([
			page('guide/a', 0, { title: 'A en' }),
			page('guide/b', 1, { title: 'B en' }),
			{
				...page('ref/x', 0, { title: 'X en' }),
				filePath: 'docs/01-ref/00-x/+doc.svx',
				order: [1, 0]
			}
		]);
		const fr = collection([page('guide/a', 0, { title: 'A fr' })]);
		const s = site({
			outline: dimensions({
				axes: { locale: { values: ['en', 'fr'], default: 'en', fallback: true } },
				resolve: ({ locale }) => (locale === 'fr' ? fr : en)
			})
		});
		const tree = await s.nav({ slug: 'fr/guide/a' });
		expect(
			tree.map((g) => [
				g.kind === 'group' ? g.label : '',
				leaves(g.kind === 'group' ? g.items : []).map((l) => l.href)
			])
		).toEqual([
			['Guide', ['/fr/guide/a', '/fr/guide/b']],
			['Ref', ['/fr/ref/x']]
		]);
	});

	it('has prev/next in its coordinate, and its neighbours point at it', async () => {
		const s = fallback_site();
		const c = await s.page('fr/guide/c');
		expect(c?.trail.prev?.href).toBe('/fr/guide/b');
		expect(c?.trail.next?.href).toBe('/fr/guide/d');
		expect((await s.page('fr/guide/b'))?.trail.next?.href).toBe('/fr/guide/c');
	});

	it('a draft visible in preview is native, not a fallback', async () => {
		const view = await fallback_site().page('fr/guide/d', { context: { preview: true } });
		expect(view?.entry.data.title).toBe('D fr');
		expect(view?.fallback).toBeNull();
	});
});
