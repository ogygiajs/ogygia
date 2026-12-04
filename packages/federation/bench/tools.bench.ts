// The typed stubs for a peer's widget catalog, as `widgetStubs` writes them for CI to compare: a
// catalog of widgets with and without declared props.
import { bench } from '@bench/heisenbench/bench';
import { widgetStubs } from '../src/tools.ts';

function catalog(n: number) {
	const names = Array.from({ length: n }, (_, i) => `widget-${i}`);
	const widgets: Record<string, { props?: string[] }> = {};
	for (let i = 0; i < n; i += 2) widgets[names[i]] = { props: ['title', 'href', `slot${i}`] };
	return { names, widgets };
}

bench(
	'widget stubs: a catalog of twenty widgets, half with props',
	({ c }) => widgetStubs(c, 'https://cms.example.com').length,
	{
		setup: () => ({ c: catalog(20) }),
		scale: (_ctx, k) => ({ c: catalog(20 * k) })
	}
);
