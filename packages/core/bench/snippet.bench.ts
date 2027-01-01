// Freezing bare snippets at an island boundary: each one rendered once on the server to the HTML
// that crosses (RenderSnippet.svelte through `render()`). Per island, with the snippets a CMS block
// hands its island: text, elements, blocks, nested renders and a child component.
import { bench } from '@bench/heisenbench/bench';
import type { Snippet } from 'svelte';
import { prepare_region_props } from '../src/region-snippet.ts';
import { SnippetRender } from '../src/snippet-render.ts';
import { page_of } from './fixtures.ts';
import * as FreezeHost from '../test/_fixtures/snippet-freeze/FreezeHost.svelte';

SnippetRender.install();

const NAMES = ['text', 'elements', 'blocks', 'nested', 'component', 'odd', 'one_param'];
const SNIPPETS: Record<string, Snippet> = Object.fromEntries(
	NAMES.map((n) => [
		n,
		Object.assign((FreezeHost as unknown as Record<string, Snippet>)[n]!, {
			[Symbol.for('ogygia.snippet')]: true
		})
	])
);

bench(
	'snippet freeze: an island handed seven bare snippets',
	({ props }) => prepare_region_props(props),
	{
		setup: () => ({ props: Object.fromEntries(NAMES.map((n) => [n, SNIPPETS[n]])) }),
		scale: (_, k) => ({
			props: Object.fromEntries(
				Array.from({ length: 7 * k }, (_, i) => [`s${i}`, SNIPPETS[NAMES[i % NAMES.length]!]])
			)
		})
	}
);

bench(
	'props prep: an island handed a plain page.data tree, every array checked for extra keys',
	({ props }) => prepare_region_props(props),
	{
		setup: () => ({ props: { data: page_of(4) } }),
		scale: (_, k) => ({ props: { data: page_of(4 * k) } })
	}
);

const rows = (n: number) =>
	Array.from({ length: n }, (_, i) => ({
		id: i,
		name: `Row ${i}`,
		tags: ['a', 'b', `t${i % 7}`],
		price: { amount: i * 3, currency: 'EUR' },
		on: i % 2 === 0
	}));

bench(
	'props prep: 5,000 rows, each holding a Date, every Date and its class read',
	({ held }) => prepare_region_props({ rows: held }),
	{
		setup: () => ({ held: rows(5_000).map((r) => ({ ...r, at: new Date(r.id) })) }),
		scale: (_, k) => ({ held: rows(5_000 * k).map((r) => ({ ...r, at: new Date(r.id) })) })
	}
);

bench(
	'props prep: 5,000 rows, each holding a small Map, every Map entry walked',
	({ held }) => prepare_region_props({ rows: held }),
	{
		setup: () => ({ held: rows(5_000).map((r) => ({ ...r, m: new Map([['k', r.id]]) })) }),
		scale: (_, k) => ({ held: rows(5_000 * k).map((r) => ({ ...r, m: new Map([['k', r.id]]) })) })
	}
);

bench(
	'props prep: 5,000 plain records, each record asked its kind',
	({ held }) => prepare_region_props({ rows: held }),
	{
		setup: () => ({ held: rows(5_000) }),
		scale: (_, k) => ({ held: rows(5_000 * k) })
	}
);

const bare = (n: number) => rows(n).map((r) => Object.assign(Object.create(null) as object, r));

bench(
	'props prep: 5,000 null-prototype records, each record asked its kind',
	({ held }) => prepare_region_props({ rows: held }),
	{
		setup: () => ({ held: bare(5_000) }),
		scale: (_, k) => ({ held: bare(5_000 * k) })
	}
);
