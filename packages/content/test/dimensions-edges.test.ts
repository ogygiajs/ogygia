// The edges of reading a dimensions site from one coordinate: a fallback group that shares a name
// with the coordinate's own, the old tree() call, a related page only another coordinate has, and a
// bare link to a version-numbered page that does not exist.
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as v from 'valibot';
import { content } from '../src/index.ts';
import type { Heading, Source, SourceEntry } from '../src/index.ts';
import { site } from '../src/site/site.ts';
import { dimensions } from '../src/site/dimensions.ts';
import { links } from '../src/site/checks.ts';
import { outline, type Outline } from '../src/site/outline.ts';

type Meta = { headings: Heading[]; links?: Array<{ href: string; text?: string }> };

function fromArray(entries: SourceEntry<Meta>[]): Source<Meta> {
	const map = new Map(entries.map((e) => [e.id, e]));
	return { get: async (id) => map.get(id) ?? null, refs: async () => entries.slice() };
}

const entry = (id: string, n: number, data: Record<string, unknown>, meta: Partial<Meta> = {}) =>
	({
		id,
		filePath: `docs/00-guide/0${n}-${id.split('/').pop()}/+doc.svx`,
		order: [0, n],
		data,
		meta: { headings: [], ...meta }
	}) as unknown as SourceEntry<Meta>;

const coll = (entries: SourceEntry<Meta>[]) =>
	content({
		loader: fromArray(entries),
		schema: v.object({ title: v.string(), related: v.optional(v.array(v.string()), []) }),
		relations: (self) => ({ related: self })
	});

afterEach(() => vi.restoreAllMocks());

describe('a fallback group named like one of the coordinate’s own', () => {
	it('merges into it: one Guide group, the fallback pages where the default puts them, then the coordinate’s own', async () => {
		const en = coll([entry('guide/a', 0, { title: 'A' }), entry('guide/b', 1, { title: 'B' })]);
		const fr = coll([entry('guide/fr-only', 2, { title: 'FR' })]);
		const s = site({
			outline: dimensions({
				axes: { locale: { values: ['en', 'fr'], default: 'en', fallback: true } },
				resolve: ({ locale }) => (locale === 'fr' ? fr : en)
			})
		});
		const tree = await s.nav({ slug: 'fr/guide/fr-only' });
		expect(
			tree.map((g) => [
				g.kind === 'group' ? g.label : g.kind,
				g.kind === 'group' ? g.items.map((l) => (l.kind === 'leaf' ? l.href : '')) : []
			])
		).toEqual([['Guide', ['/fr/guide/a', '/fr/guide/b', '/fr/guide/fr-only']]]);
	});
});

describe('the old tree(base, coord, ctx) call', () => {
	it('is told its third argument is not read', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const d = dimensions({
			axes: { locale: { values: ['en', 'fr'], default: 'en' } },
			resolve: () => coll([entry('guide/a', 0, { title: 'A' })])
		});
		await (d.tree as (...a: unknown[]) => Promise<unknown>)('/docs', undefined, { preview: true });
		expect(
			warn.mock.calls.filter((c) => String(c[0]).includes('content_tree_third_argument'))
		).toHaveLength(1);
	});
});

describe('a related page only another coordinate has', () => {
	it('stays out of the links, and the app is told once per page and entry', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const shared = coll([
			entry('guide/a', 0, { title: 'A', related: ['guide/old'] }),
			entry('guide/old', 1, { title: 'Old' })
		]);
		const whole = outline(shared);
		const v2_places_no_relations: Outline = {
			tree: whole.tree.bind(whole),
			resolve: whole.resolve.bind(whole),
			addresses: whole.addresses.bind(whole),
			neighbors: whole.neighbors.bind(whole),
			alias: whole.alias.bind(whole),
			aliases: whole.aliases.bind(whole)
		};
		const s = site({
			outline: dimensions({
				axes: { version: { values: ['v2', 'v1'], default: 'v2' } },
				resolve: ({ version }) => (version === 'v1' ? outline(shared) : v2_places_no_relations)
			})
		});
		expect((await s.page('guide/a'))?.trail.related).toEqual([]);
		await s.page('guide/a');
		expect(
			warn.mock.calls.filter((c) => String(c[0]).includes('content_related_in_other_coordinate'))
		).toHaveLength(1);
	});
});

describe('links() and a dotted page id', () => {
	it('judges an all-digit tail as a page id, and skips a file extension', async () => {
		const s = site({
			outline: coll([
				entry(
					'guide',
					0,
					{ title: 'Guide' },
					{
						links: [
							{ href: 'releases/0.99', text: 'notes' },
							{ href: 'diagram.png', text: 'img' }
						]
					}
				)
			]),
			checks: [links()]
		});
		expect((await s.check()).map((f) => f.message)).toEqual([
			'\'releases/0.99\': missing page — link text "notes"'
		]);
	});
});

describe('two coordinates whose axis values run together', () => {
	it('each read its own outline', async () => {
		const asked: string[] = [];
		const s = site({
			outline: dimensions({
				axes: { a: { values: ['x', 'x\0y'] }, b: { values: ['z', 'y\0z'] } },
				resolve: ({ a, b }) => {
					asked.push(`${a}+${b}`);
					return coll([entry('guide/a', 0, { title: `${a}+${b}` })]);
				}
			})
		});
		await s.nav({ slug: 'x\0y/guide/a' });
		await s.nav({ slug: 'y\0z/guide/a' });
		expect(asked).toEqual(['x\0y+z', 'x+y\0z']);
	});
});
