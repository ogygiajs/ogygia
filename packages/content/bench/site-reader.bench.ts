// A dimensions site read the way a reader at one coordinate reads it: a fallback language's sidebar
// (its own pages and the default's, grafted), a fallback page's prev/next and related links, the
// old addresses that follow fallback, and the links() check over bare ids and dotted ids.
import { bench } from '@bench/heisenbench/bench';
import * as v from 'valibot';
import { registry, type Registry } from '@ogygia/machine';
// (from its own module, never the package's index, which loads the site's components: see
// lifecycle.bench.ts)
import { content } from '../src/factory.ts';
import type { Source, SourceEntry } from '../src/source.ts';
import { site } from '../src/site/site.ts';
import { dimensions } from '../src/site/dimensions.ts';
import { links } from '../src/site/checks.ts';
import { outline, reader_of } from '../src/site/outline.ts';

function fresh<T>(ctx: T): T {
	const graph = (globalThis as Record<symbol, { all?: Registry<unknown> } | undefined>)[
		Symbol.for('ogygia.content.graph')
	];
	if (graph) graph.all = registry();
	return ctx;
}

type Meta = { headings: Array<{ id: string; depth: number; text: string }>; links: unknown[] };
const schema = v.object({
	title: v.string(),
	related: v.optional(v.array(v.string()), []),
	redirect_from: v.optional(v.string())
});

const entry = (id: string, group: number, n: number, data: Record<string, unknown>, links_ = []) =>
	({
		id,
		filePath: `docs/0${group}-g/0${n}-${id.split('/').pop()}/+doc.svx`,
		order: [group, n],
		data,
		meta: { headings: [{ id: 'run', depth: 2, text: 'Run' }], links: links_ }
	}) as unknown as SourceEntry<Meta>;

function corpus(lang: string, pages: number, translated: number) {
	const entries: SourceEntry<Meta>[] = [];
	for (let i = 0; i < (lang === 'en' ? pages : translated); i++)
		entries.push(
			entry(
				`g/p${i}`,
				i % 3,
				i,
				{
					title: `P${i} ${lang}`,
					related: i > 0 ? [`g/p${i - 1}`] : [],
					...(lang === 'en' && i === pages - 1 ? { redirect_from: 'g/old' } : {})
				},
				[
					{ href: `g/p${(i + 1) % pages}#run` },
					{ href: `g/p${(i + 2) % pages}` },
					{ href: 'releases/0.17' },
					{ href: 'diagram.png' }
				] as never
			)
		);
	const map = new Map(entries.map((e) => [e.id, e]));
	return content({
		schema,
		relations: (self) => ({ related: self }),
		loader: {
			get: async (id) => map.get(id) ?? null,
			refs: async () => entries.slice()
		} as Source<Meta>
	});
}

bench(
	'content: a reader in a fallback language reads its sidebar, pages, links and old addresses',
	async ({ n }) => {
		const en = corpus('en', n, n);
		const fr = corpus('fr', n, Math.ceil(n / 2));
		const s = site({
			outline: dimensions({
				axes: { locale: { values: ['en', 'fr'], default: 'en', fallback: true } },
				resolve: ({ locale }) => outline(locale === 'fr' ? fr : en)
			}),
			prevNext: 'graph',
			checks: [links()]
		});
		let read = (await s.nav({ slug: 'fr/g/p0' })).length;
		for (let i = 0; i < n; i++) {
			const view = await s.page(`fr/g/p${i}`);
			read += (view?.trail.related.length ?? 0) + (view?.trail.prev ? 1 : 0);
			if (await reader_of(s.outline, `fr/g/p${i}`).alias('g/old', {})) read++;
		}
		read += (await s.entries()).length;
		read += (await s.check()).length;
		return read;
	},
	{ setup: () => fresh({ n: 6 }), scale: (_ctx, k) => fresh({ n: 6 * k }) }
);
