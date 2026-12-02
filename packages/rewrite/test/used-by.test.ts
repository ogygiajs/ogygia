// `RewriteSheet.usedBy`: a restored host whose own tree holds an element a sheet names gets the
// sheet's key in its `og-shadow`, after its own.
import { describe, expect, it } from 'vitest';
import { rewrite } from '../src/index.ts';
import type { ElementRewrite, RewriteResult, RewriteSheet } from '../src/types.ts';
import { doc, island, response } from './fixtures/response.ts';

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

	for (const used of [1, '', ' ', 'x y', 'x-a.b', '.', '.a.b', '.a b', ['x-a', 2], {}, null])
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
