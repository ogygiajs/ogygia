// The docs shell honors what the site's data says: a group's `collapsed`, every switcher axis, and
// the site's title (#2284).
import { createRawSnippet } from 'svelte';
import { render } from 'svelte/server';
import { afterEach, describe, expect, it } from 'vitest';
import DocsShell from '../src/site/components/DocsShell.svelte';
import Sidebar from '../src/site/components/Sidebar.svelte';
import type { SiteMeta } from '../src/site/site.ts';
import type { NavTree } from '../src/site/types.ts';
import { page } from '../../core/test/_stubs/app-state.ts';

const children = createRawSnippet(() => ({ render: () => '<p>body</p>' }));

const nav: NavTree = [
	{
		kind: 'group',
		label: 'Start',
		items: [{ kind: 'leaf', slug: 'a', href: '/docs/a', title: 'A' }]
	},
	{
		kind: 'group',
		label: 'Reference',
		collapsed: true,
		items: [{ kind: 'leaf', slug: 'ref/b', href: '/docs/ref/b', title: 'B' }]
	}
];

afterEach(() => {
	page.url = new URL('http://localhost/');
});

describe('the sidebar folds a group the outline marks collapsed', () => {
	it('a collapsed group renders closed; a group with no collapsed does not fold', async () => {
		page.url = new URL('http://localhost/docs/a');
		const { body } = await render(Sidebar, { props: { nav } });
		expect(body).toMatch(/<details class="og-nav-fold"><summary class="og-nav-label">Reference/);
		expect(body).not.toMatch(/<details[^>]*>\s*<summary class="og-nav-label">Start/);
	});

	it('a collapsed group that holds the current page renders open', async () => {
		page.url = new URL('http://localhost/docs/ref/b');
		const { body } = await render(Sidebar, { props: { nav } });
		expect(body).toMatch(
			/<details class="og-nav-fold" open[^>]*><summary class="og-nav-label">Reference/
		);
	});
});

const shell = async (meta: SiteMeta, props: Record<string, unknown> = {}) =>
	(await render(DocsShell, { props: { meta, base: '/docs', children, ...props } })).body;

describe('the docs shell', () => {
	it('shows a switcher for an axis with any name', async () => {
		const out = await shell({
			nav,
			switcher: [
				{
					axis: 'channel',
					label: 'Channel',
					current: 'beta',
					options: [
						{ value: 'stable', href: '/docs/a', current: false, missing: false },
						{ value: 'beta', href: '/docs/beta/a', current: true, missing: false }
					]
				}
			]
		});
		expect(out).toMatch(/og-sw-value[^>]*>beta</);
	});

	it("brands the header with the site's title when no title is passed", async () => {
		const out = await shell({
			nav,
			switcher: null,
			data: { title: 'Acme Docs', description: '', origin: 'https://example.com' }
		});
		expect(out).toMatch(/class="og-cheader-brand"[^>]*>Acme Docs</);
	});
});
