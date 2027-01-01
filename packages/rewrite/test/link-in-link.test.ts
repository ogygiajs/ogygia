import { describe, expect, test } from 'vitest';
import { rewrite } from '../src/index.ts';
import { close_failure } from '../src/reversible.ts';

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

describe('a page link with a block in it (#2642)', () => {
	test('an </a> past a <div> leaves the matched elements after it to the rewrite', async () => {
		const res = await rewrite({
			match: 'x-',
			render: async (els) => els.map((e) => ({ html: e.html }))
		}).check(doc('<a href="/o"><div>t</a><x-link>go</x-link></div>'), {
			kind: 'document',
			csr: true
		});
		expect(res.failed.map((f) => f.error)).toEqual([]);
	});
});

describe('the render check’s message for a link inside a link', () => {
	test('a later failure that the nested link did not cause is not blamed on it', () => {
		const why = close_failure('<x-c><a>1<a>2</a><span></div></span></x-c>')?.why ?? '';
		expect(why).toContain('</div>');
		expect(why).not.toContain('inside an <a>');
	});

	test('an <a> that adopts the outer one away past a block leaves nothing open', () => {
		expect(close_failure('<a><div><a>x</a></div>')).toBeNull();
	});
});

describe('the render check and settle read a host mark alike', () => {
	test('a host mark settle cannot read stands nothing in, so a link inside a link fails', () => {
		expect(close_failure('<x-c og-h="zz"><a>o<div><a>x</a></div></a></x-c>')).not.toBeNull();
	});

	test('a render that goes the settle way still reads its text: text a table moves, with a marked <b> open, is contested', () => {
		expect(close_failure('<b og-h="0"><a>1<a>2</a></a><table>x</table></b>')?.contested).toBe(true);
	});

	test('a host mark settle reads stands the render’s link in', () => {
		expect(close_failure('<x-c og-h="0"><a>o<div><a>x</a></div></a></x-c>')).toBeNull();
	});
});
