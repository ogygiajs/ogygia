// What the build makes of one component, as `inspectRegions` reads it for a script: both legs of
// the region transform over a page of each kind of mark (an island, a lake, a kept island, a hole,
// a live region, a raw held region), one the build refuses and one Svelte cannot parse.
import { bench } from '@bench/heisenbench/bench';
import { inspectRegions } from '../src/inspect/index.ts';

const SOURCES = [
	"<script>import Counter from './Counter.svelte' with { wake: 'visible' }; import Box from './Box.svelte' with { wake: 'none' };</script><Counter /><Box />",
	"<script>import Cart from './Cart.svelte' with { wake: 'load', keep: 'cart' };</script><Cart />",
	"<script>import Feed from './Feed.svelte' with { render: 'deferred', fetch: 'idle' };</script><Feed />",
	"<script>import Price from './Price.svelte' with { render: 'live' };</script><Price />",
	"<script>import Raw from './Raw.svelte' with { region: 'raw' };</script><Raw />",
	"<script>import Bad from './Bad.svelte' with { render: 'deferred', wake: 'load' };</script><Bad />",
	'{#if}',
	'<h1>hi</h1>'
];

bench(
	'inspectRegions: each kind of mark, a refused one and an unparsable one, both legs',
	({ sources }) => {
		let n = 0;
		for (const source of sources) {
			const r = inspectRegions(source, { filename: 'Page.svelte' });
			n += r.regions.length + (r.ok ? 1 : 0);
		}
		return n;
	},
	{
		setup: () => ({ sources: SOURCES }),
		scale: (ctx, k) => ({ sources: Array.from({ length: k }, () => ctx.sources).flat() })
	}
);
