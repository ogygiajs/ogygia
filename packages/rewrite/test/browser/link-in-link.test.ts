import { expect, test } from 'vitest';
import { rewrite } from '../../src/index.ts';

const doc = (b: string) => `<html><head></head><body>${b}</body></html>`;
const link = rewrite({
	match: 'x-',
	render: (elements) =>
		elements.map(({ html }) => {
			if (!html.startsWith('<x-link')) return { html };
			const open = html.indexOf('>') + 1;
			const close = html.lastIndexOf('</x-link>');
			return {
				html: `${html.slice(0, open - 1)} og-shadow="x-link"><a class="inner" href="/inner"><slot>${html.slice(open, close)}</slot></a></x-link>`,
				sheets: [{ key: 'x-link', css: ':host{display:inline}', scope: 'shadow' as const }]
			};
		})
});
const HOST = '<x-link><!--[0--><span class="go">Go</span><!--]--></x-link>';
const CASES: [string, string][] = [
	['a>div', `<a href="/o"><div>${HOST}</div></a><p class="after">after</p>`],
	['a>p', `<a href="/o"><p>${HOST}</p></a><p class="after">after</p>`],
	['a>section', `<a href="/o"><section>${HOST}</section></a><p class="after">after</p>`],
	[
		'a>table>td',
		`<a href="/o"><table><tbody><tr><td>${HOST}</td></tr></tbody></table></a><p class="after">after</p>`
	],
	['a>div>span', `<a href="/o"><div><span>${HOST}</span></div></a><p class="after">after</p>`],
	['a>span>div', `<a href="/o"><span><div>${HOST}</div></span></a><p class="after">after</p>`],
	['a>div two', `<a href="/o"><div>${HOST}</div><div>${HOST}</div></a><p class="after">after</p>`],
	['a>div>p', `<a href="/o"><div><p>${HOST}</p></div></a><p class="after">after</p>`],
	['a>li', `<a href="/o"><ul><li>${HOST}</li></ul></a><p class="after">after</p>`],
	['a>h3', `<a href="/o"><h3>${HOST}</h3></a><p class="after">after</p>`]
];
test.each(CASES.flatMap(([n, b]) => [true, false].map((csr) => [n, b, csr] as const)))(
	'%s csr=%s round-trips',
	async (_, body, csr) => {
		const r = await link.check(doc(body), { kind: 'document', csr });
		expect(r.failed).toEqual([]);
		expect(r.mismatches).toEqual([]);
		const d = r.dom as Document;
		const outer = d.querySelector('a[href="/o"]')!;
		expect(outer, r.html).not.toBeNull();
		const hosts = Array.from(d.querySelectorAll('x-link'));
		for (const h of hosts) {
			expect(outer.contains(h), `host inside the page link\n${d.body.innerHTML}`).toBe(true);
			const inner = h.shadowRoot?.querySelector('a.inner') ?? h.querySelector('a.inner');
			expect(inner, `inner <a> restored\n${d.body.innerHTML}`).not.toBeNull();
		}
		for (const s of Array.from(d.querySelectorAll('span.go')))
			expect(s.closest('x-link'), d.body.innerHTML).not.toBeNull();
		expect(d.querySelector('og-as'), d.body.innerHTML).toBeNull();
		const after = d.querySelector('p.after')!;
		expect(outer.contains(after), d.body.innerHTML).toBe(false);
	}
);

const RENDERS: Record<string, (inner: string) => string> = {
	'a-past-h3': (inner) =>
		`<div class="w"><h3><a class="t">Title</a></h3><slot>${inner}</slot></div>`,
	'a-direct': (inner) => `<a class="t">Title</a><slot>${inner}</slot>`,
	'a-in-span': (inner) => `<span><a class="t">Title</a></span><slot>${inner}</slot>`
};
const PAGES: Record<string, string> = {
	root: '<a href="/p"><x-card><!--[0--><b>body</b><!--]--></x-card></a><p class="after">after</p>',
	'root-past-div':
		'<a href="/p"><div><x-card><!--[0--><b>body</b><!--]--></x-card></div></a><p class="after">after</p>',
	nested:
		'<x-box><a href="/p"><x-card><!--[0--><b>body</b><!--]--></x-card></a></x-box><p class="after">after</p>',
	'nested-past-div':
		'<x-box><a href="/p"><div><x-card><!--[0--><b>body</b><!--]--></x-card></div></a></x-box><p class="after">after</p>',
	'nested-past-p':
		'<x-box><a href="/p"><p><x-card><!--[0--><b>body</b><!--]--></x-card></p></a></x-box><p class="after">after</p>',
	'nested-past-td':
		'<x-box><a href="/p"><table><tbody><tr><td><x-card><!--[0--><b>body</b><!--]--></x-card></td></tr></tbody></table></a></x-box><p class="after">after</p>'
};
const M = Object.keys(RENDERS).flatMap((r) =>
	Object.keys(PAGES).flatMap((p) => [true, false].map((csr) => [r, p, csr] as const))
);
test.each(M)('render %s page %s csr %s', async (rn, pn, csr) => {
	const card = RENDERS[rn];
	const r = await rewrite({
		match: 'x-',
		render: async (els) =>
			els.map((e) => ({
				html: e.html.replace(
					/<x-card([^>]*)>([\s\S]*?)<\/x-card>/,
					(_, a: string, inner: string) => `<x-card${a} og-shadow="x-card">${card(inner)}</x-card>`
				)
			}))
	}).check(doc(PAGES[pn]), { kind: 'document', csr });
	expect(r.failed).toEqual([]);
	expect(r.mismatches).toEqual([]);
	const d = r.dom as Document;
	const outer = d.querySelector('a[href="/p"]')!;
	const c = d.querySelector('x-card')!;
	expect(outer.contains(c), d.body.innerHTML).toBe(true);
	expect(
		c.querySelector('b')?.textContent ?? c.shadowRoot?.querySelector('b')?.textContent,
		d.body.innerHTML
	).toBe('body');
	expect(d.querySelector('og-as'), d.body.innerHTML).toBeNull();
	expect(outer.contains(d.querySelector('p.after')), d.body.innerHTML).toBe(false);
});

test.each([7, 8, 9])(
	'a page link %i blocks deep around a host: restored or refused, never a mismatch',
	async (n) => {
		const open = '<div>'.repeat(n);
		const close = '</div>'.repeat(n);
		const r = await link.check(
			doc(`<a href="/o">${open}<a href="/q">t</a>${HOST}${close}</a><p class="after">after</p>`),
			{ kind: 'document', csr: true }
		);
		expect(r.mismatches).toEqual([]);
	}
);
