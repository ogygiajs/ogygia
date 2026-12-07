import { describe, expect, test } from 'vitest';
import { rewrite } from '../src/index.ts';

const RENDERS: Record<string, (inner: string) => string> = {
	'a-past-h3': (inner) =>
		`<div class="w"><h3><a class="t">Title</a></h3><slot>${inner}</slot></div>`,
	'a-direct': (inner) => `<a class="t">Title</a><slot>${inner}</slot>`,
	'a-in-span': (inner) => `<span><a class="t">Title</a></span><slot>${inner}</slot>`
};
const PAGES: Record<string, string> = {
	root: '<a href="/p"><x-card>body</x-card></a>',
	'root-past-div': '<a href="/p"><div><x-card>body</x-card></div></a>',
	nested: '<x-box><a href="/p"><x-card>body</x-card></a></x-box>',
	'nested-past-div': '<x-box><a href="/p"><div><x-card>body</x-card></div></a></x-box>'
};
const CASES = Object.keys(RENDERS).flatMap((render) =>
	Object.keys(PAGES).flatMap((page) => [true, false].map((csr) => [render, page, csr] as const))
);

const doc = (body: string) => `<html><head></head><body>${body}</body></html>`;

describe('a link a render puts inside a page link (#2641)', () => {
	test.each(CASES)(
		'render %s, page %s, csr %s: the render’s <a> goes out as a stand-in and nothing fails',
		async (render, page, csr) => {
			const card = RENDERS[render];
			const res = await rewrite({
				match: 'x-',
				render: async (els) =>
					els.map((e) => ({
						html: e.html.replace(
							/<x-card([^>]*)>([\s\S]*?)<\/x-card>/,
							(_, attrs: string, inner: string) => `<x-card${attrs}>${card(inner)}</x-card>`
						)
					}))
			}).check(doc(PAGES[page]), { kind: 'document', csr });
			expect(res.failed.map((f) => f.error)).toEqual([]);
			expect(res.html).toContain('<og-as class="t" tag="a">Title</og-as>');
			expect(res.html).toContain('<a href="/p">');
		}
	);

	test('a nested <a> the page itself writes still fails its element, and the error names a link inside a link', async () => {
		const res = await rewrite({
			match: 'x-',
			render: async (els) => els.map((e) => ({ html: e.html }))
		}).check(doc('<x-box><a href="/p"><a href="/q">inner</a></a></x-box>'), {
			kind: 'document',
			csr: true
		});
		expect(res.failed.map((f) => f.error)).toEqual([
			expect.stringContaining('an <a> inside an <a>')
		]);
	});
});

describe('a render’s <a> under a page <a> with a block between (#2642)', () => {
	const link = rewrite({
		match: 'x-link',
		render: (elements) =>
			elements.map(({ html }) => {
				const open = html.indexOf('>') + 1;
				const close = html.lastIndexOf('</x-link>');
				return {
					html: `${html.slice(0, open - 1)} og-shadow="x-link"><a class="inner" href="/inner"><slot>${html.slice(open, close)}</slot></a></x-link>`,
					sheets: [{ key: 'x-link', css: ':host{display:inline}', scope: 'shadow' as const }]
				};
			})
	});
	const HOST = '<x-link><!--[0--><span>Go</span><!--]--></x-link>';
	test.each([
		['the host directly in a <div>', `<div>${HOST}</div>`, false],
		['the host directly in an <a>', `<a href="/outer">${HOST}</a>`, true],
		['the host in a <div> in an <a>', `<a href="/outer"><div>${HOST}</div></a>`, true],
		['the host in a <p> in an <a>', `<a href="/outer"><p>${HOST}</p></a>`, true],
		['the host in a <section> in an <a>', `<a href="/outer"><section>${HOST}</section></a>`, true],
		['the host in a <span> in an <a>', `<a href="/outer"><span>${HOST}</span></a>`, true]
	])('%s: it restores with no mismatch', async (_, body, stands_in) => {
		const r = await link.check(doc(body), { kind: 'document', csr: true });
		expect(r.mismatches).toEqual([]);
		expect(r.html.includes('<og-as class="inner" href="/inner" tag="a">')).toBe(stands_in);
	});
});
