// `RewriteSheet.usedBy`: a restored host whose own tree holds an element a sheet names gets the
// sheet's key in its `og-shadow`, after its own.
import { describe, expect, it } from 'vitest';
import { rewrite } from '../src/index.ts';
import type { ElementRewrite, RewriteResult, RewriteSheet } from '../src/types.ts';
import { doc, island, response } from './fixtures/response.ts';

const NBSP = String.fromCharCode(0xa0);

const sheet = (key: string, usedBy?: RewriteSheet['usedBy']): RewriteSheet => ({
	key,
	css: `.${key}{}`,
	scope: 'shadow',
	...(usedBy === undefined ? {} : { usedBy })
});

/** A scoped render of `tag`: `tree` before Svelte's children (in a slot), its own sheet `own`. */
function card(
	tag: string,
	tree: string,
	sheets: readonly RewriteSheet[] = [],
	own = `${tag}.shadow`
): ElementRewrite {
	return {
		match: [tag],
		render: (els) =>
			els.map((el): RewriteResult => {
				const gt = el.html.indexOf('>');
				const end = el.html.lastIndexOf(`</${tag}>`);
				const open = el.restored
					? `${el.html.slice(0, gt)} og-shadow="${own}">`
					: el.html.slice(0, gt + 1);
				return {
					html: `${open}<div class="sc-${tag}">${tree}<slot>${el.html.slice(gt + 1, end)}</slot></div></${tag}>`,
					sheets
				};
			})
	};
}

const shadow_of = (html: string, tag: string) =>
	new RegExp(`<${tag} [^>]*og-shadow="([^"]*)"`).exec(html)?.[1];

describe('usedBy', () => {
	it('a self-closed svg among Svelte’s children closes itself: the element after it is in the host’s tree', async () => {
		const svg_child: ElementRewrite = {
			match: ['x-card'],
			render: (els) =>
				els.map((el) => {
					const gt = el.html.indexOf('>');
					const end = el.html.lastIndexOf('</x-card>');
					const inner = el.html.slice(gt + 1, end).replace('></svg>', '/>');
					return {
						html: `${el.html.slice(0, gt)} og-shadow="own"><slot>${inner}<x-button>b</x-button></slot></x-card>`,
						sheets: [sheet('btn', 'x-button')]
					};
				})
		};
		const { pass, failed } = response([svg_child]);
		const out = await pass.region('<x-card><svg></svg></x-card>');
		expect(failed).toEqual([]);
		expect(out).toContain('<svg og-c="0.0"/><x-button>');
		expect(shadow_of(out, 'x-card')).toBe('own btn');
	});

	it('the render’s og-shadow keys split on any HTML whitespace: a key it already lists after a tab is not added again', async () => {
		const out = await response([
			card('x-card', '<x-button>b</x-button>', [sheet('b', 'x-button')], 'a\tb')
		]).pass.region('<x-card>hi</x-card>');
		expect(shadow_of(out, 'x-card')).toBe('a\tb');
	});

	it('a host whose og-shadow follows a newline or a tab gets the keys of the sheets its tree uses, as one after a space does', async () => {
		for (const sep of ['\n', '\t', '\r\n', '\f']) {
			const lined: ElementRewrite = {
				match: ['x-card'],
				render: (els) =>
					els.map((el) => ({
						html: el.html.replace(
							/^<x-card([^>]*)>([^]*)<\/x-card>$/,
							`<x-card$1${sep}og-shadow="x-card.shadow"><x-button>b</x-button><slot>$2</slot></x-card>`
						),
						sheets: [sheet('btn', 'x-button')]
					}))
			};
			const out = await response([lined]).pass.region('<x-card>hi</x-card>');
			expect(/og-shadow="([^"]*)"/.exec(out)?.[1]).toBe('x-card.shadow btn');
		}
	});

	it('a restored host whose own tree has an element of the tag gets the key after its own', async () => {
		const out = await response([
			card('x-card', '<x-button>b</x-button>', [sheet('btn', 'x-button')])
		]).pass.region('<x-card>hi</x-card>');
		expect(shadow_of(out, 'x-card')).toBe('x-card.shadow btn');
	});

	it('a class names the elements that carry it, a tag name matches in any case, and a sheet that names nothing there is left out', async () => {
		const out = await response([
			card('x-card', '<span class="a sc-x-icon b">i</span><X-Badge>2</X-Badge><x-chip>c</x-chip>', [
				sheet('icon', '.sc-x-icon'),
				sheet('badge', ['x-badge']),
				sheet('chip', 'X-Chip'),
				sheet('menu', ['x-menu', '.sc-x-menu'])
			])
		]).pass.region('<x-card>hi</x-card>');
		expect(shadow_of(out, 'x-card')).toBe('x-card.shadow icon badge chip');
	});

	it('the children Svelte gave the host are its light DOM: an element there never counts', async () => {
		const out = await response([
			card('x-card', '<i>own</i>', [sheet('btn', 'x-button'), sheet('em', '.em')])
		]).pass.region('<x-card><x-button class="em">b</x-button></x-card>');
		expect(shadow_of(out, 'x-card')).toBe('x-card.shadow');
	});

	it("'*' names every restored host of the response; a host without a plan stays without one", async () => {
		const plain: ElementRewrite = {
			match: ['x-plain'],
			render: (els) => els.map((el) => ({ html: el.html, sheets: [sheet('all', '*')] }))
		};
		const out = await response([card('x-card', '<i>own</i>'), plain]).pass.region(
			'<x-card>a</x-card><x-plain>p</x-plain><x-card>b</x-card>'
		);
		expect([...out.matchAll(/og-shadow="([^"]*)"/g)].map((m) => m[1])).toEqual([
			'x-card.shadow all',
			'x-card.shadow all'
		]);
		expect(out).toContain('<x-plain>p</x-plain>');
	});

	it('a key the host names already is not named twice, and the keys come in the order the sheets were declared', async () => {
		const out = await response([
			card(
				'x-card',
				'<x-b>b</x-b><x-a>a</x-a>',
				[sheet('a', 'x-a'), sheet('b', 'x-b'), sheet('mine', 'x-a')],
				'mine'
			)
		]).pass.region('<x-card>hi</x-card>');
		expect(shadow_of(out, 'x-card')).toBe('mine a b');
	});

	it('the first sheet of a key wins: a later one with the same key adds no usedBy', async () => {
		const out = await response([
			card('x-card', '<x-button>b</x-button>', [sheet('btn'), sheet('btn', 'x-button')])
		]).pass.region('<x-card>hi</x-card>');
		expect(shadow_of(out, 'x-card')).toBe('x-card.shadow');
	});

	it('a sheet another rewrite declared counts: a component library’s button rendered inside a card’s own tree', async () => {
		const button: ElementRewrite = {
			match: ['x-button'],
			render: (els) =>
				els.map((el) => ({
					html: el.html.replace('<x-button', '<x-button class="sc-x-button-h"'),
					sheets: [sheet('x-button', 'x-button')]
				}))
		};
		const out = await response([card('x-card', '<x-button>b</x-button>'), button]).pass.region(
			'<x-card>hi</x-card>'
		);
		expect(out).toContain('class="sc-x-button-h"');
		expect(shadow_of(out, 'x-card')).toBe('x-card.shadow x-button');
	});

	it('a nested restored host: an element of its own tree counts for it, not for the host it sits in', async () => {
		const out = await response([
			card('x-inner', '<x-button>b</x-button>', [sheet('btn', 'x-button')]),
			card('x-outer', '<i>o</i>')
		]).pass.region('<x-outer><x-inner>in</x-inner></x-outer>');
		expect(shadow_of(out, 'x-inner')).toBe('x-inner.shadow btn');
		expect(shadow_of(out, 'x-outer')).toBe('x-outer.shadow');
	});

	it('in a document, a sheet an earlier chunk declared counts for a later chunk’s host; a later chunk’s sheet never reaches an earlier host', async () => {
		const sheets = (el: { html: string }) =>
			el.html.includes('first') ? [sheet('early', 'x-button')] : [sheet('late', 'x-button')];
		const own = card('x-card', '<x-button>b</x-button>', [], 'own');
		const rw: ElementRewrite = {
			match: ['x-card'],
			render: async (els, ctx) => {
				const out = await own.render(els, ctx);
				return out.map((r, i) => ({ html: (r as { html: string }).html, sheets: sheets(els[i]) }));
			}
		};
		const { chunk } = response([rw]);
		const a = await chunk(doc(island('<x-card>first</x-card>')).replace('</body></html>', ''), {
			done: false
		});
		const b = await chunk(`${island('<x-card>second</x-card>')}</body></html>`);
		expect(shadow_of(a.html, 'x-card')).toBe('own early');
		expect(shadow_of(b.html, 'x-card')).toBe('own early late');
	});

	it('two rewrites over one host: keys come in rewrite order, the earlier rewrite’s first', async () => {
		const later: ElementRewrite = {
			match: ['x-card'],
			render: (els) => els.map((el) => ({ html: el.html, sheets: [sheet('b', 'x-b')] }))
		};
		const out = await response([
			card('x-card', '<x-a>a</x-a><x-b>b</x-b>', [sheet('a', 'x-a')], 'own'),
			later
		]).pass.region('<x-card>hi</x-card>');
		expect(shadow_of(out, 'x-card')).toBe('own a b');
	});

	it('two rewrites declaring one key: the earlier rewrite’s sheet is the first, and its usedBy is the one that counts', async () => {
		const later: ElementRewrite = {
			match: ['x-card'],
			render: (els) => els.map((el) => ({ html: el.html, sheets: [sheet('k', 'x-b')] }))
		};
		const out = await response([
			card('x-card', '<x-b>b</x-b>', [sheet('k', 'x-a')], 'own'),
			later
		]).pass.region('<x-card>hi</x-card>');
		expect(shadow_of(out, 'x-card')).toBe('own');
	});

	it('a document chunk orders sheets like a region answer: rewrite order, then page order, though the page has the later rewrite’s element first', async () => {
		const css = (key: string, text: string, usedBy: string): RewriteSheet => ({
			key,
			css: text,
			scope: 'shadow',
			usedBy
		});
		const first: ElementRewrite = {
			match: ['x-other'],
			render: (els) =>
				els.map((el) => ({
					html: el.html,
					sheets: [css('one', '.one{}', 'x-a'), css('k', '.FIRST{}', 'x-a')]
				}))
		};
		const second = card('x-card', '<x-a>a</x-a>', [
			css('two', '.two{}', 'x-a'),
			css('k', '.SECOND{}', 'x-zzz')
		]);
		const inner = '<x-card>c</x-card><x-other>o</x-other>';
		const answer = await response([first, second]).pass.region(inner);
		const page = await response([first, second]).chunk(doc(island(inner)));
		const page_html = `${page.head}${page.html}${page.body}`;
		for (const out of [answer, page_html]) {
			expect(shadow_of(out, 'x-card')).toBe('x-card.shadow one k two');
			expect(out).toContain('.FIRST{}');
			expect(out).not.toContain('.SECOND{}');
		}
	});

	it('a key an earlier chunk sent without usedBy keeps that sheet: a later chunk’s usedBy for the key adds nothing', async () => {
		const own = card('x-card', '<x-button>b</x-button>', [], 'own');
		const rw: ElementRewrite = {
			match: ['x-card'],
			render: async (els, ctx) => {
				const out = await own.render(els, ctx);
				return out.map((r, i) => ({
					html: (r as { html: string }).html,
					sheets: [els[i].html.includes('first') ? sheet('k') : sheet('k', 'x-button')]
				}));
			}
		};
		const { chunk } = response([rw]);
		const a = await chunk(doc(island('<x-card>first</x-card>')).replace('</body></html>', ''), {
			done: false
		});
		const b = await chunk(`${island('<x-card>second</x-card>')}</body></html>`);
		expect(shadow_of(a.html, 'x-card')).toBe('own');
		expect(shadow_of(b.html, 'x-card')).toBe('own');
	});

	it('no sheet with usedBy: the output is what it was without the option', async () => {
		const html = '<x-card><x-button>b</x-button></x-card>';
		const a = await response([
			card('x-card', '<x-button>b</x-button>', [sheet('btn')])
		]).pass.region(html);
		const b = await response([
			card('x-card', '<x-button>b</x-button>', [{ key: 'btn', css: '.btn{}', scope: 'shadow' }])
		]).pass.region(html);
		expect(a).toBe(b);
		expect(shadow_of(a, 'x-card')).toBe('x-card.shadow');
	});

	for (const used of [1, '', ' ', 'x y', '-x', '.', '.a.b', '.a b', ['x-a', 2], {}, null])
		it(`a usedBy that is not tag names, classes or '*' fails the element: ${JSON.stringify(used)}`, async () => {
			const { pass, failed } = response([
				card('x-card', '<i>own</i>', [{ ...sheet('k'), usedBy: used } as RewriteSheet])
			]);
			const out = await pass.region('<x-card>hi</x-card>');
			expect(failed.map((f) => [f.code, f.error])).toEqual([
				[
					'rewrite_element_failed',
					"a sheet's usedBy is a tag name, a .class or '*', or a list of them"
				]
			]);
			expect(out).not.toContain('og-shadow');
		});

	it('usedBy combines with attrs: a page sheet keeps its attrs on its tag, and its key is still added', async () => {
		const { chunk, failed } = response([
			card('x-card', '<x-button>b</x-button>', [
				{
					key: 'btn',
					css: '.btn{}',
					scope: 'page',
					attrs: { media: 'screen', 'data-lib': 'x' },
					usedBy: ['x-button', '.sc-x-button']
				}
			])
		]);
		const out = await chunk(doc(island('<x-card>hi</x-card>')));
		expect(failed).toEqual([]);
		expect(out.head).toBe('<style data-og-head="btn" media="screen" data-lib="x">.btn{}</style>');
		expect(shadow_of(out.html, 'x-card')).toBe('x-card.shadow btn');
	});

	it('.check() restores a host with the keys usedBy added, with nothing missing', async () => {
		const r = await rewrite(
			card('x-card', '<x-button>b</x-button>', [sheet('x-card.shadow'), sheet('btn', 'x-button')])
		).check('<x-card>hi</x-card>');
		expect(r.failed).toEqual([]);
		expect(r.restored).toBe(1);
		expect(shadow_of(r.html, 'x-card')).toBe('x-card.shadow btn');
	});
});

describe('sheet order', () => {
	const page_sheet = (key: string): RewriteSheet => ({ key, css: `.${key}{}`, scope: 'page' });
	const with_sheets = (tag: string, sheets: readonly RewriteSheet[]): ElementRewrite => ({
		match: [tag],
		render: (els) => els.map((el) => ({ html: el.html, sheets }))
	});
	const tag_at = (html: string, key: string) => html.indexOf(`data-og-head="${key}"`);
	const head_part = '<!doctype html><html><head><title>t</title></head><body>';

	describe('page sheets go out in rewrite order, though the page has the later rewrite’s element first', () => {
		const defs = () => [
			with_sheets('x-a', [page_sheet('A')]),
			with_sheets('x-b', [page_sheet('B')])
		];
		const inner = '<x-b>b</x-b><x-a>a</x-a>';

		it('a region answer', async () => {
			const out = await response(defs()).pass.region(inner);
			expect(tag_at(out, 'A')).toBeGreaterThan(-1);
			expect(tag_at(out, 'A')).toBeLessThan(tag_at(out, 'B'));
		});

		it('a document chunk while the head is open: into the head, A then B', async () => {
			const out = await response(defs()).chunk(doc(island(inner)));
			expect(out.head).toBe(
				'<style data-og-head="A">.A{}</style><style data-og-head="B">.B{}</style>'
			);
			expect(out.html).not.toContain('data-og-head');
		});

		it('a document chunk after the head closed: all before the chunk’s first changed element, A then B', async () => {
			const { chunk } = response(defs());
			await chunk(head_part, { done: false });
			const out = await chunk(`${island(inner)}</body></html>`);
			expect(out.head).toBe('');
			expect(tag_at(out.html, 'A')).toBeGreaterThan(-1);
			expect(tag_at(out.html, 'A')).toBeLessThan(tag_at(out.html, 'B'));
			expect(tag_at(out.html, 'B')).toBeLessThan(out.html.indexOf('<x-b'));
		});
	});

	describe('once the head has closed, sheets go where the document applies them, never inside a template', () => {
		const wraps = {
			'a plain template': (inner: string) => `<x-host><template>${inner}</template></x-host>`,
			'a declarative shadow root': (inner: string) =>
				`<x-host><template shadowrootmode="open">${inner}</template></x-host>`
		};
		const sheets = {
			page: (key: string): RewriteSheet => ({ key, css: `.${key}{}`, scope: 'page' }),
			shadow: (key: string): RewriteSheet => ({ key, css: `.${key}{}`, scope: 'shadow' })
		};
		const outside = (html: string, key: string) => {
			const at = tag_at(html, key);
			let depth = 0;
			const before = html
				.slice(0, html.lastIndexOf('<', at))
				.replace(/<template data-og-head=[^>]*>.*?<\/template>/g, '');
			for (const m of before.matchAll(/<(\/?)template\b/g)) depth += m[1] ? -1 : 1;
			return at > -1 && depth === 0;
		};
		const run = async (body: string, defs: ElementRewrite[]) => {
			const { chunk } = response(defs);
			await chunk(head_part, { done: false });
			const out = await chunk(`${island(body)}</body></html>`);
			return `${out.html}${out.body}`;
		};

		for (const [wrap_name, wrap] of Object.entries(wraps))
			for (const [scope, make] of Object.entries(sheets)) {
				it(`${scope} sheets of an element in ${wrap_name} and one after it: both before the later element, outside the template`, async () => {
					const html = await run(`${wrap('<x-a>a</x-a>')}<x-b>b</x-b>`, [
						with_sheets('x-a', [make('A')]),
						with_sheets('x-b', [make('B')])
					]);
					expect(outside(html, 'A')).toBe(true);
					expect(outside(html, 'B')).toBe(true);
					expect(tag_at(html, 'A')).toBeLessThan(tag_at(html, 'B'));
					expect(tag_at(html, 'B')).toBeLessThan(html.indexOf('<x-b'));
				});

				it(`${scope} sheets when every rewritten element is in ${wrap_name}: right after the template closes`, async () => {
					const html = await run(`${wrap('<x-a>a</x-a><x-b>b</x-b>')}<p>p</p>`, [
						with_sheets('x-a', [make('A')]),
						with_sheets('x-b', [make('B')])
					]);
					const tag = (key: string) =>
						scope === 'page'
							? `<style data-og-head="${key}">.${key}{}</style>`
							: `<template data-og-head="${key}"><style>.${key}{}</style></template>`;
					const closed = html.indexOf('</template>') + '</template>'.length;
					expect(html.slice(closed).startsWith(`${tag('A')}${tag('B')}`)).toBe(true);
				});
			}

		const region_open = '<ogygia-region entry="./a.js" data-og-fp="f1">';
		const A = '<style data-og-head="A">.A{}</style>';
		const B = '<style data-og-head="B">.B{}</style>';
		const META = '<meta name="ogygia-first-load">';

		it('a sheet held back by a template goes right after it closes, in its own chunk, not at the end of the body: a later chunk’s element of the key streams after it', async () => {
			const { chunk } = response([with_sheets('x-a', [page_sheet('A')])]);
			await chunk(head_part, { done: false });
			const one = await chunk(`${region_open}<template><x-a>in</x-a></template><p>p</p>`, {
				done: false
			});
			const two = await chunk(`<x-a>outside</x-a></ogygia-region></body></html>`);
			expect(one.html).toBe(`${region_open}<template><x-a>in</x-a></template>${A}<p>p</p>`);
			expect(`${two.html}${two.body}`).not.toContain('data-og-head');
		});

		it('a template spanning chunks: the sheets wait for its close, in the next chunk, right after it', async () => {
			const { chunk } = response([with_sheets('x-a', [page_sheet('A')])]);
			await chunk(head_part, { done: false });
			const one = await chunk(`${region_open}<x-host><template><x-a>in</x-a>`, { done: false });
			const two = await chunk('</template></x-host><p>p</p>', { done: false });
			const three = await chunk('<p>q</p></ogygia-region></body></html>');
			expect(one.html).not.toContain('data-og-head');
			expect(two.html).toBe(`</template>${A}</x-host><p>p</p>`);
			expect(`${three.html}${three.body}`).not.toContain('data-og-head');
		});

		it('sheets waiting from an earlier chunk go out first: A from chunk one, then B from chunk two, after the template both sat in', async () => {
			const { chunk } = response([
				with_sheets('x-a', [page_sheet('A')]),
				with_sheets('x-b', [page_sheet('B')])
			]);
			await chunk(head_part, { done: false });
			await chunk(`${region_open}<x-host><template><x-a>a</x-a>`, { done: false });
			const two = await chunk('<x-b>b</x-b></template></x-host><p>p</p>', { done: false });
			expect(two.html).toBe(`<x-b>b</x-b></template>${A}${B}</x-host><p>p</p>`);
		});

		it('sheets waiting from an earlier chunk go at the next chunk’s first free point, not a later one', async () => {
			const { chunk } = response([
				with_sheets('x-a', [page_sheet('A')]),
				with_sheets('x-b', [page_sheet('B')])
			]);
			await chunk(head_part, { done: false });
			await chunk(`${region_open}<x-host><template><x-a>a</x-a>`, { done: false });
			const two = await chunk(
				'</template></x-host><x-b>b</x-b><template><p></p></template><p>p</p>',
				{ done: false }
			);
			expect(two.html).toBe(
				`</template>${A}</x-host>${B}<x-b>b</x-b><template><p></p></template><p>p</p>`
			);
		});

		it('a template inside a rewritten element is no free point: sheets waiting from an earlier chunk go before that element, not inside it', async () => {
			const { chunk } = response([
				with_sheets('x-a', [page_sheet('A')]),
				with_sheets('x-b', [page_sheet('B')])
			]);
			await chunk(head_part, { done: false });
			await chunk(`${region_open}<x-host><template><x-a>a</x-a>`, { done: false });
			const two = await chunk('</template></x-host><x-b><template><i>t</i></template></x-b>', {
				done: false
			});
			expect(two.html).toBe(`</template>${A}</x-host>${B}<x-b><template><i>t</i></template></x-b>`);
		});

		it('inside an outer template, a rewritten element’s own template frees nothing: the sheet waits for the outer one to close', async () => {
			const { chunk: inside } = response([with_sheets('x-a', [page_sheet('A')])]);
			await inside(head_part, { done: false });
			await inside(`${region_open}<x-host><template><x-a>a</x-a>`, { done: false });
			const held = await inside('<x-a><template><i>t</i></template></x-a>', { done: false });
			expect(held.html).toBe('<x-a><template><i>t</i></template></x-a>');
			const closed = await inside('</template></x-host><p>p</p>', { done: false });
			expect(closed.html).toBe(`</template>${A}</x-host><p>p</p>`);
		});

		it('a template inside a template: the sheet waits for the outer one to close, not the inner', async () => {
			const { chunk } = response([with_sheets('x-a', [page_sheet('A')])]);
			await chunk(head_part, { done: false });
			const out = await chunk(
				'<template><x-host><template shadowrootmode="open"><x-a>a</x-a></template></x-host></template><p>p</p>',
				{ done: false }
			);
			expect(out.html).toBe(
				`<template><x-host><template shadowrootmode="open"><x-a>a</x-a></template></x-host></template>${META}${A}<p>p</p>`
			);
		});

		it('a stray end tag inside a template does not end it: the sheet waits for the template’s own close', async () => {
			const { chunk } = response([with_sheets('x-a', [page_sheet('A')])]);
			await chunk(head_part, { done: false });
			const out = await chunk('<div><template></div><x-a>a</x-a></template><p>p</p>', {
				done: false
			});
			expect(out.html).toBe(`<div><template></div><x-a>a</x-a></template>${META}${A}<p>p</p>`);
		});

		it('a body chunk whose template never closes writes the waiting sheets ahead of the restore script that needs them', async () => {
			const { chunk } = response([
				card('x-b', '<i>b</i>', [], 'own'),
				with_sheets('x-a', [page_sheet('A')])
			]);
			await chunk(head_part, { done: false });
			await chunk(`${region_open}<x-b>b</x-b>`, { done: false });
			const out = await chunk('<template><x-a>a</x-a></body></html>');
			expect(out.body.startsWith(A)).toBe(true);
			expect(out.body).toContain('<script');
			expect(out.html).not.toContain(A);
		});

		it('the last chunk ending with sheets still waiting, and no script to go before, writes them at its end', async () => {
			const { chunk } = response([with_sheets('x-a', [page_sheet('A')])]);
			await chunk(head_part, { done: false });
			const out = await chunk('<template><x-a>a</x-a>');
			expect(out.html).toBe(`<template><x-a>a</x-a>${META}${A}`);
		});
	});

	it('a winning sheet is written before an earlier element that names its key, once the head has closed', async () => {
		const later = card('x-card', '<x-button>b</x-button>', [], 'own');
		const defs: ElementRewrite[] = [
			{
				match: ['x-card'],
				render: async (els, ctx) => {
					const out = await later.render(els, ctx);
					return out.map((r) => ({ html: (r as { html: string }).html }));
				}
			},
			with_sheets('x-late', [{ key: 'btn', css: '.btn{}', scope: 'page', usedBy: 'x-button' }])
		];
		const { chunk } = response(defs);
		await chunk(head_part, { done: false });
		const out = await chunk(`${island('<x-card>c</x-card><x-late>l</x-late>')}</body></html>`);
		expect(shadow_of(out.html, 'x-card')).toBe('own btn');
		expect(tag_at(out.html, 'btn')).toBeGreaterThan(-1);
		expect(tag_at(out.html, 'btn')).toBeLessThan(out.html.indexOf('<x-card'));
	});

	describe('one rewrite over several elements: page order', () => {
		const by_text = (sheets: (text: string) => RewriteSheet[]) => {
			const own = card('x-card', '<x-a>a</x-a>', [], 'own');
			return {
				match: ['x-card'],
				render: async (els, ctx) => {
					const out = await own.render(els, ctx);
					return out.map((r, i) => ({
						html: (r as { html: string }).html,
						sheets: sheets(els[i].html)
					}));
				}
			} satisfies ElementRewrite;
		};
		const shadow = (key: string, css: string, usedBy: string): RewriteSheet => ({
			key,
			css,
			scope: 'shadow',
			usedBy
		});
		const same_key = by_text((t) =>
			t.includes('first') ? [shadow('k', '.FIRST{}', 'x-a')] : [shadow('k', '.SECOND{}', 'x-zzz')]
		);
		const two_keys = by_text((t) =>
			t.includes('first') ? [shadow('one', '.one{}', 'x-a')] : [shadow('two', '.two{}', 'x-a')]
		);
		const inner = '<x-card>first</x-card><x-card>second</x-card>';
		const outs = async (rw: ElementRewrite) => {
			const answer = await response([rw]).pass.region(inner);
			const page = await response([rw]).chunk(doc(island(inner)));
			return { answer, page: `${page.head}${page.html}${page.body}` };
		};
		const shadows = (html: string) =>
			[...html.matchAll(/<x-card [^>]*og-shadow="([^"]*)"/g)].map((m) => m[1]);

		for (const where of ['answer', 'page'] as const) {
			const named = where === 'answer' ? 'a region answer' : 'a document chunk';

			it(`two elements declaring one key: the earlier element’s sheet wins and its usedBy counts (${named})`, async () => {
				const out = (await outs(same_key))[where];
				expect(shadows(out)).toEqual(['own k', 'own k']);
				expect(out).toContain('.FIRST{}');
				expect(out).not.toContain('.SECOND{}');
			});

			it(`keys from several elements follow page order (${named})`, async () => {
				const out = (await outs(two_keys))[where];
				expect(shadows(out)).toEqual(['own one two', 'own one two']);
				expect(tag_at(out, 'one')).toBeGreaterThan(-1);
				expect(tag_at(out, 'one')).toBeLessThan(tag_at(out, 'two'));
			});
		}
	});
});

describe('sheet keys', () => {
	for (const scope of ['shadow', 'page'] as const)
		for (const key of ['a b', 'a\tb', ' a', 'a\n', 'a\fb', 'a\rb'])
			it(`a ${scope} sheet key with HTML whitespace fails the element, since og-shadow splits keys on it: ${JSON.stringify(key)}`, async () => {
				const { pass, failed } = response([
					card('x-card', '<i>own</i>', [{ key, css: '.a{}', scope }])
				]);
				const out = await pass.region('<x-card>hi</x-card>');
				expect(failed.map((f) => [f.code, f.error])).toEqual([
					[
						'rewrite_element_failed',
						"a sheet's key has no HTML whitespace (space, tab, line feed, form feed, carriage return): og-shadow lists keys split by it"
					]
				]);
				expect(out).not.toContain('og-shadow');
			});

	it('a sheet key with whitespace HTML does not split on (a no-break space) is a key like any other', async () => {
		const { pass, failed } = response([
			card('x-card', '<i>own</i>', [{ key: `a${NBSP}b`, css: '.a{}', scope: 'page' }])
		]);
		const out = await pass.region('<x-card>hi</x-card>');
		expect(failed).toEqual([]);
		expect(out).toContain(`data-og-head="a${NBSP}b"`);
	});

	it('a key of the render’s og-shadow with a no-break space stays one key when usedBy adds one', async () => {
		const out = await response([
			card('x-card', '<x-button>b</x-button>', [sheet('btn', 'x-button')], `a${NBSP}b own`)
		]).pass.region('<x-card>hi</x-card>');
		expect(shadow_of(out, 'x-card')).toBe(`a${NBSP}b own btn`);
	});

	it('a class with a no-break space is one class, and does not match .a', async () => {
		const out = await response([
			card('x-card', `<span class="a${NBSP}b">s</span>`, [sheet('a', '.a')], 'own')
		]).pass.region('<x-card>hi</x-card>');
		expect(shadow_of(out, 'x-card')).toBe('own');
	});

	it('a usedBy class with a no-break space is one class: accepted, and it matches that class', async () => {
		const { pass, failed } = response([
			card('x-card', `<span class="a${NBSP}b">s</span>`, [sheet('k', `.a${NBSP}b`)], 'own')
		]);
		const out = await pass.region('<x-card>hi</x-card>');
		expect(failed).toEqual([]);
		expect(shadow_of(out, 'x-card')).toBe('own k');
	});

	it('a usedBy tag name may be any valid custom element name, like x-é', async () => {
		const { pass, failed } = response([card('x-card', '<x-é>e</x-é>', [sheet('k', 'x-é')], 'own')]);
		const out = await pass.region('<x-card>hi</x-card>');
		expect(failed).toEqual([]);
		expect(shadow_of(out, 'x-card')).toBe('own k');
	});

	it('a usedBy tag name lowers ASCII letters only, as HTML does: x-É matches <x-É>, not <x-é>', async () => {
		const { pass, failed } = response([card('x-card', '<x-É>e</x-É>', [sheet('k', 'x-É')], 'own')]);
		const out = await pass.region('<x-card>hi</x-card>');
		expect(failed).toEqual([]);
		expect(shadow_of(out, 'x-card')).toBe('own k');
		const other = await response([
			card('x-card', '<x-é>e</x-é>', [sheet('k', 'X-É')], 'own')
		]).pass.region('<x-card>hi</x-card>');
		expect(shadow_of(other, 'x-card')).toBe('own');
	});

	it('a usedBy tag name may hold a character above U+FFFF, as a custom element name may', async () => {
		const name = `x-${String.fromCodePoint(0x10000)}`;
		const { pass, failed } = response([
			card('x-card', `<${name}>e</${name}>`, [sheet('k', name)], 'own')
		]);
		const out = await pass.region('<x-card>hi</x-card>');
		expect(failed).toEqual([]);
		expect(shadow_of(out, 'x-card')).toBe('own k');
	});

	it('a usedBy tag name may hold a dot, like the custom element x-a.b', async () => {
		const out = await response([
			card('x-card', '<x-a.b>b</x-a.b>', [sheet('dot', 'x-a.b')])
		]).pass.region('<x-card>hi</x-card>');
		expect(shadow_of(out, 'x-card')).toBe('x-card.shadow dot');
	});
});
