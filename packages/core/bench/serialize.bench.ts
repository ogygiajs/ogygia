// Server serialization: an island's props on the wire (the JSON and devalue lanes), the page seed
// and the references islands make into it, and the document tail that writes them all out. Per
// island and per page, on the palaestra's CMS page (twenty ~35 KB blocks, a ~300 KB header config).
import { bench } from '@bench/heisenbench/bench';
import { encode_island_graph } from '../src/island-graph.ts';
import { decode_island_graph } from '../src/island-graph-read.ts';
import { MeasureMemo, measure } from '../src/seed-refs.ts';
import { SeedIndex, StructureHashes } from '../src/seed-index.ts';
import { DocumentTail } from '../src/server/document-tail.ts';
import { region_fingerprint } from '../src/server/fingerprint.ts';
import { PageSeed } from '../src/server/page-seed.ts';
import { devalue_text } from '../src/server/devalue-text.ts';
import { PropsWire, __heisenbench as props_wire } from '../src/server/props-wire.ts';
import { encode_region_props } from '../src/server/region-props.ts';
import { block, header, island_entry, page_of, page_tree, rich_block } from './fixtures.ts';

bench(
	'props wire: a CMS block on the JSON lane',
	({ props }) => new PropsWire(props, 'block').wire(null),
	{
		setup: () => ({ props: block(3) })
	}
);

bench(
	'props wire: a block with a Date and a Map on the devalue lane',
	({ props }) => new PropsWire(props, 'block').wire(null),
	{ setup: () => ({ props: rich_block(3) }) }
);

bench(
	'props wire: the header config (300 KB, not in the seed)',
	({ props }) => new PropsWire(props, 'header').wire(null),
	{ setup: () => ({ props: header() }) }
);

bench(
	'island fingerprint: forty-eight small props texts and the header config',
	({ small, big }) => {
		let n = 0;
		for (let i = 0; i < small.length; i++)
			n += region_fingerprint(island_entry(i), small[i]!).length;
		return n + region_fingerprint(island_entry(99), big).length;
	},
	{
		setup: () => ({
			small: Array.from({ length: 48 }, (_, i) =>
				JSON.stringify({ label: `Card ${i}`, n: i, tone: i % 2 ? 'warm' : 'cool', on: true })
			),
			big: new PropsWire(header(), 'header').canonical
		})
	}
);

bench(
	'props wire: live snippet entries in a devalue payload',
	({ text }) => props_wire.live_entries_in(text),
	{
		setup: () => {
			const parts: string[] = [];
			for (let i = 0; i < 200; i++) {
				parts.push(
					`"${'x'.repeat(400)}"`,
					`"${island_entry(i % 12)}"`,
					`"/docs/${i}/ogygia/og-region.x"`
				);
			}
			return { text: `[${parts.join(',')}]` };
		}
	}
);

bench('measure: the walk over a page.data tree', ({ tree }) => measure(tree, new MeasureMemo()), {
	setup: () => ({ tree: page_of(4) }),
	scale: (_ctx, k) => ({ tree: page_of(4 * k) })
});

bench(
	'measure: a big JSON prop, 5,000 rows, each array and object walked by its own keys',
	({ prop }) => measure(prop, new MeasureMemo()),
	{
		setup: () => ({ prop: rows(5_000) }),
		scale: (_ctx, k) => ({ prop: rows(5_000 * k) })
	}
);

bench(
	'structure hashes: the structural hash of a page.data tree',
	({ tree }) => new StructureHashes().of(tree),
	{
		setup: () => ({ tree: page_of(4) }),
		scale: (_ctx, k) => ({ tree: page_of(4 * k) })
	}
);

bench(
	'seed refs: twenty islands pass the seed its own blocks',
	({ data }) => {
		const index = new SeedIndex(data, 96);
		let count = 0;
		for (const b of data.catalog.blocks) count += index.plan({ block: b }).count;
		return count;
	},
	{ setup: () => ({ data: page_tree() }), scale: (_ctx, k) => ({ data: page_of(20 * k) }) }
);

bench(
	'seed index: the seed walked after the islands that hold its blocks were measured',
	({ data }) => {
		const memo = new MeasureMemo();
		for (const block of data.catalog.blocks) measure({ block }, memo);
		const index = new SeedIndex(data, 96, memo);
		let count = 0;
		for (const b of data.catalog.blocks) count += index.plan({ block: b }).count;
		return count;
	},
	{ setup: () => ({ data: page_tree() }), scale: (_ctx, k) => ({ data: page_of(20 * k) }) }
);

bench(
	'seed refs: twenty islands pass clones, matched by structure',
	({ data, props }) => {
		const index = new SeedIndex(data, 96);
		let count = 0;
		for (const p of props) count += index.plan(p).count;
		return count;
	},
	{
		setup: () => clones_of(page_tree()),
		scale: (_ctx, k) => clones_of(page_of(20 * k))
	}
);

function clones_of(data: ReturnType<typeof page_tree>) {
	return { data, props: data.catalog.blocks.map((b) => ({ block: structuredClone(b) })) };
}

/** The seed's devalue writer, as the handle hands it (server/document-seeds.ts `seed_codecs`). */
const seed_text = ((v: unknown) => devalue_text(v, {})) as Parameters<typeof PageSeed.serialize>[1];

bench('page seed: the JSON lane', ({ page }) => PageSeed.serialize(page, seed_text, true), {
	setup: () => ({
		page: {
			url: { href: 'https://example.test/catalog' },
			params: {},
			route: { id: '/catalog' },
			status: 200,
			data: page_of(4)
		}
	}),
	scale: (ctx, k) => ({ page: { ...ctx.page, data: page_of(4 * k) } })
});

bench('page seed: the devalue lane', ({ page }) => PageSeed.serialize(page, seed_text, false), {
	setup: () => ({
		page: {
			url: { href: 'https://example.test/catalog' },
			params: { slug: 'catalog' },
			route: { id: '/[slug]' },
			status: 200,
			data: { ...page_tree(), updated: new Date(Date.UTC(2026, 8, 10)) }
		}
	}),
	scale: (ctx, k) => ({
		page: { ...ctx.page, data: { ...page_of(20 * k), updated: ctx.page.data.updated } }
	})
});

bench(
	'document tail: a CMS page (twenty block islands, the header, the seed)',
	({ data, header_props }) => {
		const tail = new DocumentTail();
		const islands: Array<[string, unknown]> = data.catalog.blocks.map((b, i) => [
			island_entry(i),
			{ block: b }
		]);
		islands.push([island_entry(99), header_props]);
		for (const [entry, props] of islands) {
			const plan = new PropsWire(props, entry);
			const fp = region_fingerprint(entry, plan.canonical);
			tail.props(fp, plan);
			const hrefs = [
				`/_app/immutable/chunks/svelte.js`,
				`/_app/immutable/chunks/${fp.slice(0, 6)}.js`
			];
			tail.hints(hrefs, fp);
			tail.graph(entry, hrefs, fp);
			// (the blocks share one sheet: each after the first is one more owner of it, #854)
			tail.sheet_owner('/_app/immutable/assets/blocks.css', fp);
		}
		tail.hole('h1', '/__ogygia__/r?id=1&p=abc', '');
		return tail.render(SeedIndex.of(data)).length;
	},
	{
		setup: () => ({ data: page_tree(), header_props: header() }),
		scale: (ctx, k) => ({ data: page_of(20 * k), header_props: ctx.header_props })
	}
);

bench(
	'document tail: a CMS page whose islands wake at load, with the early start of their code',
	({ data }) => {
		const tail = new DocumentTail();
		const wake = () => Array.from({ length: 21 }, (_, i) => `/_app/immutable/chunks/w${i}.js`);
		for (const [i, b] of data.catalog.blocks.entries()) {
			const entry = island_entry(i);
			const plan = new PropsWire({ block: b }, entry);
			const fp = region_fingerprint(entry, plan.canonical);
			tail.props(fp, plan);
			const hrefs = [
				`/_app/immutable/chunks/svelte.js`,
				`/_app/immutable/chunks/${fp.slice(0, 6)}.js`
			];
			tail.graph(entry, hrefs, fp);
			if (i % 2 === 0)
				tail.load_island(`/_app/immutable/og-region.${fp.slice(0, 8)}.js`, hrefs, wake);
		}
		return tail.wakes_at_load ? tail.render(SeedIndex.of(data), false, '', true).length : 0;
	},
	{
		setup: () => ({ data: page_tree() }),
		scale: (_ctx, k) => ({ data: page_of(20 * k) })
	}
);

bench(
	'region props: a hole’s props, devalue and base64url',
	({ props }) => encode_region_props(props),
	{ setup: () => ({ props: { product: block(2), at: new Date(Date.UTC(2026, 0, 1)) } }) }
);

bench(
	'island graph: forty entries encoded, then decoded',
	({ graph }) => decode_island_graph(encode_island_graph(graph)).size,
	{
		setup: () => {
			const graph = new Map<string, string[]>();
			for (let i = 0; i < 40; i++) {
				graph.set(
					island_entry(i),
					Array.from({ length: 12 }, (_, k) => `/_app/immutable/chunks/${(i * 3 + k) % 50}.js`)
				);
			}
			return { graph };
		}
	}
);

function rows(n: number) {
	return {
		rows: Array.from({ length: n }, (_, i) => ({
			id: i,
			name: `Row ${i}`,
			tags: ['a', 'b', `t${i % 7}`],
			price: { amount: i * 3, currency: 'EUR' },
			on: i % 2 === 0
		}))
	};
}
