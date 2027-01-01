// The site's machine-facing files, built from a nav tree: nested groups give up their leaves.
import { describe, expect, it } from 'vitest';
import { build_llms, build_sitemap } from '../src/site/emit.ts';
import type { NavTree } from '../src/site/types.ts';
import { dedent } from '@ogygia/core/plugin/utils';

const tree: NavTree = [
	{ kind: 'leaf', slug: 'intro', href: '/docs/intro', title: 'Intro' },
	{
		kind: 'group',
		label: 'Guide',
		items: [
			{ kind: 'leaf', slug: 'guide/a', href: '/docs/guide/a', title: 'A', summary: 'first' },
			{
				kind: 'group',
				label: 'Deeper',
				items: [{ kind: 'leaf', slug: 'guide/deep/b', href: '/docs/guide/deep/b', title: 'B' }]
			},
			{ kind: 'link', label: 'Elsewhere', href: 'https://example.com/x' }
		]
	}
];

describe('emissions over a nested nav tree', () => {
	it('the sitemap lists the leaves of nested groups, as absolute URLs', () => {
		const locs = [...build_sitemap(tree, 'https://example.com').matchAll(/<loc>(.*?)<\/loc>/g)].map(
			(m) => m[1]
		);
		expect(locs).toEqual([
			'https://example.com/docs/intro',
			'https://example.com/docs/guide/a',
			'https://example.com/docs/guide/deep/b'
		]);
	});

	it('llms.txt flattens a nested group into its section, with summaries and plain links', () => {
		const txt = build_llms(tree, 'https://example.com', { title: 'T' });
		expect(txt).toBe(
			`${dedent`
				# T

				## Pages

				- [Intro](https://example.com/docs/intro)

				## Guide

				- [A](https://example.com/docs/guide/a): first
				- [B](https://example.com/docs/guide/deep/b)
				- [Elsewhere](https://example.com/x)
			`}\n`
		);
	});
});

describe("an outline's links to the site's own pages", () => {
	const linked: NavTree = [
		{ kind: 'leaf', slug: 'blog/first', href: '/blog/first', title: 'First' },
		{ kind: 'link', label: 'Work', href: '/work' },
		{ kind: 'link', label: 'First again', href: '/blog/first' },
		{ kind: 'link', label: 'Repo', href: 'https://example.com/repo' },
		{ kind: 'link', label: 'Mirror', href: '//mirror.example.com/x' },
		{ kind: 'link', label: 'Mail', href: 'mailto:a@example.com' },
		{
			kind: 'group',
			label: 'More',
			items: [{ kind: 'link', label: 'About', href: '/about' }]
		}
	];

	it('are in the sitemap as absolute URLs, once each; links elsewhere are not (#2203)', () => {
		const locs = [
			...build_sitemap(linked, 'https://example.com').matchAll(/<loc>(.*?)<\/loc>/g)
		].map((m) => m[1]);
		expect(locs).toEqual([
			'https://example.com/blog/first',
			'https://example.com/work',
			'https://example.com/about'
		]);
	});

	it('are absolute in llms.txt, against the origin the entries use; links elsewhere stay as written (#2202)', () => {
		const txt = build_llms(linked, 'https://example.com', { title: 'T' });
		expect(txt).toContain('- [Work](https://example.com/work)\n');
		expect(txt).toContain('- [About](https://example.com/about)\n');
		expect(txt).toContain('- [Repo](https://example.com/repo)\n');
		expect(txt).toContain('- [Mirror](//mirror.example.com/x)\n');
		expect(txt).toContain('- [Mail](mailto:a@example.com)\n');
	});

	it('with markdown: true, link each entry to its .md copy; outline links stay as they are (#2202)', () => {
		const txt = build_llms(linked, 'https://example.com', { title: 'T', markdown: true });
		expect(txt).toContain('- [First](https://example.com/blog/first.md)');
		expect(txt).toContain('- [Work](https://example.com/work)\n');
		expect(txt).toContain('- [Repo](https://example.com/repo)\n');
		expect(build_llms(linked, 'https://example.com', { title: 'T' })).toContain(
			'- [First](https://example.com/blog/first)'
		);
	});
});
