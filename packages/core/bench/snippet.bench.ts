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
