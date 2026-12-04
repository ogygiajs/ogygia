// The page-request step of a lookup that runs only the loads it needs (`note_page_route`): a page
// request Kit matched teaches its path's route, into a table of the last PAGE_ROUTES_KEPT paths
// used. Then a lookup's plan for a known path (`plan_lookup`), which reads the table as a use.
import { bench } from '@bench/heisenbench/bench';
import {
	configure_render_page,
	note_page_route,
	plan_lookup,
	PAGE_ROUTES_KEPT,
	reset_page_lookups
} from '../src/server/render-page.ts';

const ROUTE = '/shop/[slug]';
const NODES = {
	'/': { nodes: [['locale'], null], universal: false },
	[ROUTE]: { nodes: [['locale'], ['user'], ['heavy']], universal: false }
} as const;

/** A process that has seen a full table of paths, its newest path last. */
function warm(): string[] {
	configure_render_page({ warn: null, nodes: NODES });
	reset_page_lookups();
	const paths = Array.from({ length: PAGE_ROUTES_KEPT }, (_, i) => `/shop/item-${i}`);
	for (const p of paths) note_page_route(p, ROUTE);
	return paths;
}

bench(
	'note_page_route: 100 page requests, half seen paths, half new, on a full table',
	({ paths }) => {
		for (let i = 0; i < 100; i++) note_page_route(i % 2 === 0 ? paths[i] : `/shop/new-${i}`, ROUTE);
	},
	{ setup: () => ({ paths: warm() }) }
);

bench(
	'note_page_route: 100 page requests of a route the build has no nodes for',
	() => {
		for (let i = 0; i < 100; i++) note_page_route(`/about-${i}`, '/about');
	},
	{ setup: () => warm() }
);

bench(
	'plan_lookup: 100 lookups of known paths on a full table',
	({ urls, need }) => {
		for (const url of urls) plan_lookup(url, need);
	},
	{
		setup: () => ({
			urls: warm()
				.slice(0, 100)
				.map((p) => new URL(`https://example.test${p}`)),
			need: new Set(['locale'])
		})
	}
);
