/**
 * The server router's CSS for pages a router module imports with `import()` (#2443), in every
 * order the build's registry and the pages can load (internal/notes/FORMAL.md, "Decisions"): the
 * registry gives its key lookup (`register_router_css_keys`, as `ogygia:server/router-css` runs),
 * each lazy page loads (`lazy_router_css`, the build's rewrite of its `import()`), and each is
 * rendered once it loaded and the registry ran (`componentCssHead` waits for the registry first).
 * Every order is a row of a `decisions()` table whose `decide` runs the real registry; the rules are
 * the docs', and each has a planted bug, another `lazy_router_css`, that it must catch.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { decisions } from '@ogygia/machine';
import { check, count } from '@ogygia/machine/testing';
import {
	lazy_router_css,
	register_router_css,
	register_router_css_keys,
	reset_router_css_keys,
	router_css_of,
	router_css_unkeyed,
	type RouterCssEntry
} from '../src/router-css.ts';

afterEach(reset_router_css_keys);

const PAGES = ['A', 'B'] as const;
type Page = (typeof PAGES)[number];
const key_of = (p: Page) => `rcss:src/lib/rtr/${p}.svelte`;
const href_of = (key: string) => `/_app/${key.slice(5)}.css`;

/** Every order of the registry's run (`K`) and each page's load (`L<page>`) and render
 *  (`R<page>`), a render after its page's load and after the registry. */
function orders(): string[] {
	const out: string[] = [];
	const go = (done: string[], left: string[]) => {
		if (left.length === 0) out.push(done.join(' '));
		for (const e of left) {
			const page = e[1];
			if (e[0] === 'R' && (!done.includes(`L${page}`) || !done.includes('K'))) continue;
			go(
				[...done, e],
				left.filter((x) => x !== e)
			);
		}
	};
	go([], ['K', 'LA', 'LB', 'RA', 'RB']);
	return out;
}

type Lazy = typeof lazy_router_css;
type Lookup = (key: string) => RouterCssEntry[];

/** The key lookup the registry gave in the run now going (null before it ran). */
let lookup: Lookup | null = null;
const LOOKUP: Lookup = (key) => [{ key: href_of(key), href: href_of(key) }];
type Plan = { A: string[]; B: string[]; unkeyed: (string | null)[] };

/** Runs `order` on the real registry, with `lazy` as the build's rewrite of a page's `import()`;
 *  `keys`: whether the registry gives a key lookup. What each render linked, and what
 *  `router_css_unkeyed` said after each step. */
async function run(order: string, lazy: Lazy, keys: boolean): Promise<Plan> {
	reset_router_css_keys();
	lookup = null;
	const pages: Record<Page, object> = { A: {}, B: {} };
	const plan: Plan = { A: [], B: [], unkeyed: [] };
	for (const e of order.split(' ')) {
		const page = e[1] as Page;
		if (e === 'K' && keys) register_router_css_keys((lookup = LOOKUP));
		if (e[0] === 'L') await lazy(Promise.resolve({ default: pages[page] }), key_of(page));
		if (e[0] === 'R') plan[page] = router_css_of(pages[page]).map((x: RouterCssEntry) => x.key);
		plan.unkeyed.push(router_css_unkeyed());
	}
	return plan;
}

const ORDERS = orders();

describe('a page a router module imports with import() has its CSS (#2443), in every order', () => {
	/** Each row run on the real registry first (decide is synchronous: the plans are made ahead). */
	async function table(lazy: Lazy, unkeyed?: () => string | null) {
		const plans = new Map<string, Plan & { said: (string | null)[] }>();
		for (const order of ORDERS)
			for (const keys of [true, false]) {
				const p = await run(order, lazy, keys);
				plans.set(`${order}|${keys}`, {
					...p,
					said: unkeyed === undefined ? p.unkeyed : p.unkeyed.map(() => unkeyed())
				});
			}
		return decisions({
			name: 'router css orders',
			inputs: { order: ORDERS, keys: [true, false] } as const,
			decide: (i) => plans.get(`${i.order}|${i.keys}`)!
		});
	}

	type Row = { input: { order: string; keys: boolean }; plan: Plan & { said: (string | null)[] } };
	const rules: Record<string, (r: Row | { input: Row['input']; refused: string }) => boolean> = {
		/** compiler CHANGELOG (#2443): "A server-router page that a router module imports with
		 *  `import()` now has its component CSS linked, in dev and in a build, without loading it
		 *  when the router starts". A page rendered links its own key's sheet, and no other page's,
		 *  whether it loaded before the registry ran or after. */
		'a lazy page rendered links its own CSS, whenever it loaded': (r) =>
			!('plan' in r) ||
			!r.input.keys ||
			PAGES.every((p) => JSON.stringify(r.plan[p]) === JSON.stringify([href_of(key_of(p))])),
		/** router_css_lazy_unkeyed: "a router page imported with `import()` (…) registered its CSS
		 *  key, but the build's router CSS registry gave no key lookup, so its CSS is never linked".
		 *  Said of a page that loaded, only while the registry gave no key lookup. */
		'the unkeyed check names a loaded page exactly while the registry gave no key lookup': (r) => {
			if (!('plan' in r)) return true;
			const steps = r.input.order.split(' ');
			return r.plan.said.every((said, i) => {
				const done = steps.slice(0, i + 1);
				const loaded = done.some((e) => e[0] === 'L');
				const keyed = r.input.keys && done.includes('K');
				return keyed || !loaded ? said === null : said !== null && said.startsWith('rcss:');
			});
		}
	};

	it('the real registry holds each rule in every order, and each planted bug breaks its own', async () => {
		const real = await table(lazy_router_css);
		expect(check(real, rules)).toBe(count(real));
		const planted: Record<string, { breaks: string; lazy: Lazy; unkeyed?: () => string | null }> = {
			/** the page's lookup read as it loads, not as it renders */
			entries_at_load: {
				breaks: 'a lazy page rendered links its own CSS, whenever it loaded',
				lazy: (loading, key) =>
					loading.then((mod) => {
						const kept = lookup?.(key) ?? [];
						register_router_css((mod as { default: object }).default, () => kept);
						return mod;
					})
			},
			/** every lazy page registered under the first key the build rewrote */
			one_key: {
				breaks: 'a lazy page rendered links its own CSS, whenever it loaded',
				lazy: (loading) => lazy_router_css(loading, key_of('A'))
			},
			/** the check said whenever a page loaded */
			unkeyed_always: {
				breaks:
					'the unkeyed check names a loaded page exactly while the registry gave no key lookup',
				lazy: lazy_router_css,
				unkeyed: () => key_of('A')
			}
		};
		for (const [name, bug] of Object.entries(planted)) {
			const t = await table(bug.lazy, bug.unkeyed);
			expect(
				() => check(t, { [bug.breaks]: rules[bug.breaks]! }),
				`planted bug ${name} is caught by ${bug.breaks}`
			).toThrow(bug.breaks);
		}
	});
});
