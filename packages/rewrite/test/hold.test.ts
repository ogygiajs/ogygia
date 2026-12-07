// `ElementRewrite.hold`: elements inside a matched one that `render` never sees, put back where the
// render left their marks.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hold_in, hold_out, holds } from '../src/hold.ts';
import { rewrite } from '../src/index.ts';
import { rewrite_pass, step_of } from '../src/pass.ts';
import type { ElementRewrite, RewriteElement } from '../src/types.ts';
import { doc, event_of, island, response } from './fixtures/response.ts';

const NBSP = String.fromCharCode(0xa0);

/** A scoped render of `<x-card>`: a frame, Svelte's children in a slot, and `edit` on the result. */
function card(seen?: RewriteElement[], edit: (html: string) => string = (h) => h): ElementRewrite {
	return {
		match: ['x-card'],
		hold: ['x-panel'],
		render: (els) =>
			els.map((el) => {
				seen?.push(el);
				const gt = el.html.indexOf('>');
				const end = el.html.lastIndexOf('</x-card>');
				const open = el.restored
					? `${el.html.slice(0, gt)} og-shadow="card">`
					: el.html.slice(0, gt + 1);
				return edit(
					`${open}<div class="frame"><slot>${el.html.slice(gt + 1, end)}</slot></div></x-card>`
				);
			})
	};
}

afterEach(() => {
	vi.restoreAllMocks();
});

describe('hold', () => {
	it('render sees each outermost held element as a mark numbered from 0, so equal elements with other held contents render once', async () => {
		const seen: RewriteElement[] = [];
		const { chunk } = response([card(seen)]);
		const one =
			'<x-card><x-panel>one<x-panel>in</x-panel></x-panel><b>x</b><x-panel>two</x-panel></x-card>';
		const two = '<x-card><x-panel>other</x-panel><b>x</b><x-panel>more</x-panel></x-card>';
		await chunk(doc(island(`${one}${two}`)));
		expect(seen).toHaveLength(1);
		expect(seen[0].html).toBe(
			'<x-card og-h="0"><og-held og-i="0"></og-held><b og-c="0.1">x</b><og-held og-i="1"></og-held></x-card>'
		);
	});

	it('each held element goes back where the render left its mark, as Svelte wrote it', async () => {
		const out = await response([card()]).pass.region(
			'<x-card><x-panel class="p"><i>held</i> text</x-panel></x-card>'
		);
		expect(out).toBe(
			'<x-card og-h="0" og-shadow="card"><div class="frame"><slot><x-panel og-c="0.0" class="p"><i>held</i> text</x-panel></slot></div></x-card>'
		);
	});

	it('the render may move a mark: the held element goes where the mark went', async () => {
		const moved = card(undefined, (h) =>
			h
				.replace('<og-held og-i="0"></og-held>', '')
				.replace('<div class="frame">', '<div class="frame"><og-held og-i="0"></og-held>')
		);
		const out = await response([moved]).pass.region(
			'<x-card><b>b</b><x-panel>p</x-panel></x-card>'
		);
		expect(out).toContain('<div class="frame"><x-panel og-c="0.1">p</x-panel><slot>');
	});

	it('attributes the render wrote on a mark go on the held element: the render’s value wins, class tokens are joined', async () => {
		const styled = card(undefined, (h) =>
			h.replace(
				'<og-held og-i="0">',
				'<og-held class="sc-x-card p" og-i="0" slot="side" title="&quot;mine&quot;">'
			)
		);
		const out = await response([styled]).pass.region(
			'<x-card><x-panel class="p own" title="svelte">p</x-panel></x-card>'
		);
		expect(out).toContain(
			'<x-panel og-c="0.0" class="p own sc-x-card" slot="side" title="&quot;mine&quot;" og-r="'
		);
	});

	it('class tokens join on HTML whitespace only: a held class with a no-break space stays one token', async () => {
		const styled = card(undefined, (h) =>
			h.replace('<og-held og-i="0">', '<og-held class="c" og-i="0">')
		);
		const out = await response([styled]).pass.region(
			`<x-card><x-panel class="a${NBSP}b">p</x-panel></x-card>`
		);
		expect(out).toContain(`<x-panel og-c="0.0" class="a${NBSP}b c"`);
	});

	it('a mark that writes an attribute twice counts the first, as a browser parses it', async () => {
		const twice = card(undefined, (h) =>
			h.replace('<og-held og-i="0">', '<og-held og-i="0" og-i="1" title="a" title="b">')
		);
		const { pass, failed } = response([twice]);
		const out = await pass.region('<x-card><x-panel>p</x-panel></x-card>');
		expect(failed).toEqual([]);
		expect(out).toContain('<x-panel og-c="0.0" title="a" og-r="');
	});

	for (const attr of ['og-c="0.0"', 'og-h="9"', 'data-og-head="k"', 'onclick="x()"', 'ONLOAD="x"'])
		it(`a mark carrying an attribute ogygia refuses fails the element: ${attr}`, async () => {
			const { pass, failed } = response([
				card(undefined, (h) => h.replace('<og-held og-i="0">', `<og-held og-i="0" ${attr}>`))
			]);
			const out = await pass.region('<x-card><x-panel>p</x-panel></x-card>');
			expect(failed.map((f) => f.code)).toEqual(['rewrite_element_failed']);
			expect(failed[0].error).toContain('cannot carry the attribute');
			expect(out).toBe('<x-card><x-panel>p</x-panel></x-card>');
		});

	it('a refused attribute on a mark is the render’s fault, said as rewrite_element_failed, never rewrite_held_lost', async () => {
		const { pass, failed } = response([
			card(undefined, (h) => h.replace('<og-held og-i="0">', '<og-held og-i="0" onclick="x()">'))
		]);
		const out = await pass.region('<x-card><x-panel>p</x-panel></x-card>');
		expect(failed).toMatchObject([{ code: 'rewrite_element_failed', name: 'x-card' }]);
		expect(out).toBe('<x-card><x-panel>p</x-panel></x-card>');
	});

	for (const [what, edit, error] of [
		[
			'dropped',
			(h: string) => h.replace('<og-held og-i="1"></og-held>', ''),
			'dropped held mark 1'
		],
		[
			'written twice',
			(h: string) => h.replace('</slot>', '<og-held og-i="0"></og-held></slot>'),
			'held mark 0 more than once'
		],
		[
			'unknown',
			(h: string) => h.replace('</slot>', '<og-held og-i="7"></og-held></slot>'),
			'did not make (og-i="7")'
		],
		[
			'without its number',
			(h: string) => h.replace('<og-held og-i="1">', '<og-held>'),
			'did not make (og-i="")'
		]
	] as const)
		it(`a mark ${what}: the element goes out as ogygia rendered it, said as rewrite_held_lost`, async () => {
			const { pass, failed } = response([card(undefined, edit)]);
			const html = '<x-card><x-panel>a</x-panel><x-panel>b</x-panel></x-card>';
			const out = await pass.region(html);
			expect(failed.map((f) => [f.code, f.name])).toEqual([['rewrite_held_lost', 'x-card']]);
			expect(failed[0].error).toContain(error);
			expect(out).toBe(html);
		});

	it('a mark the render wrote text or an element into fails the element, said as rewrite_element_failed', async () => {
		for (const inner of ['junk', '<b>junk</b>', NBSP, ` ${NBSP} `]) {
			const { pass, failed } = response([
				card(undefined, (h) =>
					h.replace('<og-held og-i="0"></og-held>', `<og-held og-i="0">${inner}</og-held>`)
				)
			]);
			const html = '<x-card><x-panel>p</x-panel></x-card>';
			expect(await pass.region(html)).toBe(html);
			expect(failed.map((f) => [f.code, f.error])).toEqual([
				['rewrite_element_failed', 'held mark 0 must stay empty: the render wrote into it']
			]);
		}
	});

	it('an </og-held> that closes no mark fails the element, so nothing after a self-closed mark ends up inside it', async () => {
		const { pass, failed } = response([
			card(undefined, (h) =>
				h.replace('<og-held og-i="0"></og-held>', '<og-held og-i="0"/>junk</og-held>')
			)
		]);
		const html = '<x-card><x-panel>p</x-panel></x-card>';
		expect(await pass.region(html)).toBe(html);
		expect(failed.map((f) => [f.code, f.error])).toEqual([
			['rewrite_element_failed', 'the render wrote an </og-held> that closes no mark']
		]);
	});

	it('a self-closed mark with its own end tag, and a mark holding only whitespace, are empty marks, as a browser reads them', async () => {
		for (const mark of ['<og-held og-i="0"/></og-held>', '<og-held og-i="0">\n\t </og-held>']) {
			const { pass, failed } = response([
				card(undefined, (h) => h.replace('<og-held og-i="0"></og-held>', mark))
			]);
			const out = await pass.region('<x-card><x-panel>p</x-panel></x-card>');
			expect(failed).toEqual([]);
			expect(out).toContain('<slot><x-panel og-c="0.0">p</x-panel></slot>');
		}
	});

	it('a mark written as one self-closed tag is put back like an empty one', async () => {
		const out = await response([
			card(undefined, (h) => h.replace('<og-held og-i="0"></og-held>', '<og-held og-i="0"/>'))
		]).pass.region('<x-card><x-panel>p</x-panel></x-card>');
		expect(out).toContain('<slot><x-panel og-c="0.0">p</x-panel></slot>');
	});

	it('with hold alone, an og-hc the render wrote is a holder ogygia did not make: the element fails, and no og-hc goes out', async () => {
		const { pass, failed } = response([
			card(undefined, (h) => h.replace('<div class="frame">', '<div class="frame" og-hc="0">'))
		]);
		const html = '<x-card><x-panel>p</x-panel></x-card>';
		const out = await pass.region(html);
		expect(out).toBe(html);
		expect(out).not.toContain('og-hc');
		expect(failed.map((f) => f.code)).toEqual(['rewrite_held_lost']);
		expect(failed[0].error).toContain('a holder ogygia did not make');
	});

	it('a restored host inside a held element keeps its og-h, and a render that drops its mark fails the element rather than lose it', async () => {
		const kept = await response([card()]).pass.region(
			'<x-card><x-panel><x-other>o</x-other></x-panel></x-card>'
		);
		expect(kept).toContain('<x-panel og-c="0.0"><x-other>o</x-other></x-panel>');
		const { pass, failed } = response([
			card(undefined, (h) => h.replace('<og-held og-i="0"></og-held>', ''))
		]);
		await pass.region('<x-card><x-panel><x-other>o</x-other></x-panel></x-card>');
		expect(failed.map((f) => f.code)).toEqual(['rewrite_held_lost']);
	});

	it('a hold test also gets el.restored, so only the elements ogygia restores are held', async () => {
		const seen: RewriteElement[] = [];
		const asked: [string, boolean][] = [];
		const restored_only: ElementRewrite = {
			...card(seen),
			hold: (name, el) => {
				asked.push([name, el.restored]);
				return name === 'x-panel' && el.restored;
			}
		};
		const out = await response([restored_only]).chunk(
			doc(
				`${island('<x-card><x-panel>owned</x-panel></x-card>')}<x-card><x-panel>server</x-panel></x-card>`
			)
		);
		expect(asked).toEqual([
			['x-panel', true],
			['x-panel', false]
		]);
		expect(seen.map((el) => el.html.includes('og-held'))).toEqual([true, false]);
		expect(out.html).toContain('owned</x-panel>');
	});

	it('the matched element itself is never held, even when hold takes its name', async () => {
		const seen: RewriteElement[] = [];
		const self: ElementRewrite = { ...card(seen), hold: 'x-' };
		await response([self]).pass.region(
			'<x-card><x-card>inner</x-card><x-panel>p</x-panel></x-card>'
		);
		expect(seen[0].html).toBe(
			'<x-card og-h="0"><og-held og-i="0"></og-held><og-held og-i="1"></og-held></x-card>'
		);
	});

	it('a held void element, and one inside svg that closes itself, are held whole', async () => {
		const seen: RewriteElement[] = [];
		const self: ElementRewrite = { ...card(seen), hold: ['input', 'circle'] };
		const out = await response([self]).pass.region(
			'<x-card><input value="a"><svg><circle r="1"/><circle r="2"></circle></svg></x-card>'
		);
		expect(seen[0].html).toBe(
			'<x-card og-h="0"><og-held og-i="0"></og-held><svg og-c="0.1"><og-held og-i="1"></og-held><og-held og-i="2"></og-held></svg></x-card>'
		);
		expect(out).toContain(
			'<input og-c="0.0" value="a"><svg og-c="0.1"><circle r="1"/><circle r="2"></circle></svg>'
		);
	});

	it('a later rewrite sees the held element put back, and may render it', async () => {
		const panel: ElementRewrite = {
			match: ['x-panel'],
			render: (els) => els.map((el) => el.html.replace('>', ' data-rendered>'))
		};
		const out = await response([card(), panel]).pass.region(
			'<x-card><x-panel>p</x-panel></x-card>'
		);
		expect(out).toContain('<x-panel og-c="0.0" data-rendered og-r=');
	});

	it('without hold, an element named like one is rendered as before', async () => {
		const seen: RewriteElement[] = [];
		const { hold: _, ...plain } = card(seen);
		await response([plain]).pass.region('<x-card><x-panel>p</x-panel></x-card>');
		expect(seen[0].html).toContain('<x-panel og-c="0.0" og-h="1"><!--og-c 1.0 t-->p</x-panel>');
	});

	it('production says rewrite_held_lost once per response and element name', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const pass = rewrite_pass(
			[step_of(card(undefined, (h) => h.replace('<og-held og-i="0"></og-held>', '')))],
			event_of(),
			{ dev: false }
		);
		await pass.region('<x-card><x-panel>a</x-panel></x-card><x-card><x-panel>b</x-panel></x-card>');
		const said = warn.mock.calls
			.map((c) => String(c[0]))
			.filter((l) => l.includes('rewrite_held_lost'));
		expect(said).toHaveLength(1);
	});

	it('.check() lists a lost mark as the element’s failure, and the failed element is not restored', async () => {
		const r = await rewrite(
			card(undefined, (h) => h.replace('<og-held og-i="0"></og-held>', ''))
		).check('<x-card><x-panel>p</x-panel></x-card>');
		expect(r.failed).toEqual([
			{
				name: 'x-card',
				error: expect.stringContaining('rewrite_held_lost: the render dropped held mark 0')
			}
		]);
		expect(r.restored).toBe(0);
	});
});

describe('holdContent', () => {
	const box = (edit: (html: string) => string = (h) => h, seen?: RewriteElement[]) => ({
		...card(seen, edit),
		hold: ['x-icon'],
		holdContent: ['x-panel']
	});

	it('render sees the holding element with one mark as its only child, numbered with hold’s marks', async () => {
		const seen: RewriteElement[] = [];
		await response([box(undefined, seen)]).pass.region(
			'<x-card><x-icon>i</x-icon><x-panel class="p"><b>held</b> text<x-icon>in</x-icon></x-panel></x-card>'
		);
		expect(seen[0].html).toBe(
			'<x-card og-h="0"><og-held og-i="0"></og-held><x-panel og-hc="1" og-c="0.1" og-h="1" class="p"><og-held og-i="1"></og-held></x-panel></x-card>'
		);
	});

	it('the content goes back in place of its mark, after what the render put before it, and the holder’s og-hc goes', async () => {
		const out = await response([
			box((h) => h.replace('<og-held og-i="0">', '<i>new</i><og-held og-i="0">'))
		]).pass.region('<x-card><x-panel class="p"><b>held</b> text</x-panel></x-card>');
		expect(out).toContain('<x-panel og-c="0.0" class="p"><i>new</i><b>held</b> text</x-panel>');
		expect(out).not.toContain('og-hc');
		expect(out).not.toContain('og-held');
	});

	it('a mark the render moved out of its holder: the content still goes back into the holder, and the moved mark goes', async () => {
		const moved = box((h) =>
			h
				.replace('<og-held og-i="0"></og-held>', '')
				.replace('<div class="frame">', '<div class="frame"><og-held og-i="0"></og-held>')
		);
		const out = await response([moved]).pass.region(
			'<x-card><x-panel><b>held</b></x-panel></x-card>'
		);
		expect(out).toContain('<div class="frame"><slot><x-panel og-c="0.0"><b>held</b></x-panel>');
		expect(out).not.toContain('og-held');
	});

	for (const [what, edit, error] of [
		[
			'its holder dropped',
			(h: string) => h.replace(' og-hc="0"', ''),
			'dropped the element that holds content 0'
		],
		[
			'its mark dropped',
			(h: string) => h.replace('<og-held og-i="0"></og-held>', ''),
			'dropped held mark 0'
		],
		[
			'its holder written twice',
			(h: string) => h.replace('</slot>', '<i og-hc="0"></i></slot>'),
			'holder of held content 0 more than once'
		]
	] as const)
		it(`held content with ${what}: the element goes out as ogygia rendered it, said as rewrite_held_lost`, async () => {
			const { pass, failed } = response([box(edit)]);
			const html = '<x-card><x-panel>p</x-panel></x-card>';
			expect(await pass.region(html)).toBe(html);
			expect(failed.map((f) => f.code)).toEqual(['rewrite_held_lost']);
			expect(failed[0].error).toContain(error);
		});

	it('a content mark carrying attributes fails the element: content takes no relocation attributes', async () => {
		const { pass, failed } = response([
			box((h) => h.replace('<og-held og-i="0">', '<og-held og-i="0" slot="side">'))
		]);
		await pass.region('<x-card><x-panel>p</x-panel></x-card>');
		expect(failed.map((f) => [f.code, f.error])).toEqual([
			[
				'rewrite_element_failed',
				'held mark 0 stands for content, which goes back into its own element: it carries no attributes'
			]
		]);
	});

	it('a holder the render closed on itself, its mark moved away, fails the element rather than put the content after it', async () => {
		const { pass, failed } = response([
			box((h) =>
				h
					.replace(
						/<x-panel og-hc="0"([^>]*)><og-held og-i="0"><\/og-held><\/x-panel>/,
						'<x-panel og-hc="0"$1/>'
					)
					.replace('</slot>', '<og-held og-i="0"></og-held></slot>')
			)
		]);
		const html = '<x-card><x-panel>p</x-panel></x-card>';
		expect(await pass.region(html)).toBe(html);
		expect(failed.map((f) => f.code)).toEqual(['rewrite_held_lost']);
		expect(failed[0].error).toContain('closed the element that holds content 0 on itself');
	});

	it('an element mark the render gave og-hc fails the element, said as rewrite_element_failed', async () => {
		const { pass, failed } = response([
			{
				...card(undefined, (h) => h.replace('<og-held og-i="0">', '<og-held og-i="0" og-hc="0">')),
				holdContent: ['x-box']
			}
		]);
		const html = '<x-card><x-panel>p</x-panel><x-box>b</x-box></x-card>';
		expect(await pass.region(html)).toBe(html);
		expect(failed.map((f) => [f.code, f.error])).toEqual([
			[
				'rewrite_element_failed',
				'held mark 0 cannot carry the attribute "og-hc": ogygia\'s marks are refused'
			]
		]);
	});

	for (const raw of ['textarea', 'script', 'style', 'title'])
		it(`content of a raw-text element is never held, since a mark inside it is text: ${raw}`, async () => {
			const seen: RewriteElement[] = [];
			const { pass, failed } = response([
				{ ...card(seen), hold: undefined, holdContent: () => true }
			]);
			const out = await pass.region(`<x-card><${raw}>a &lt; b</${raw}></x-card>`);
			expect(failed).toEqual([]);
			expect(seen[0].html).not.toContain('og-held');
			expect(out).toContain(`a &lt; b</${raw}>`);
		});

	it('its test gets el.restored too', async () => {
		const seen: RewriteElement[] = [];
		const rw = (want: boolean): ElementRewrite => ({
			...card(seen),
			hold: undefined,
			holdContent: (name, el) => name === 'x-panel' && el.restored === want
		});
		await response([rw(false)]).pass.region('<x-card><x-panel>p</x-panel></x-card>');
		await response([rw(true)]).pass.region('<x-card><x-panel>p</x-panel></x-card>');
		expect(seen.map((el) => el.html.includes('og-hc="0"'))).toEqual([false, true]);
	});
});

describe('hold_out on a foreign root', () => {
	it('an svg the held elements sit in directly counts as foreign: a self-closed path is held whole, each one', () => {
		expect(hold_out('<svg><path d="M0 0"/><path d="M1 1"/></svg>', holds('path'), null)).toEqual({
			html: '<svg><og-held og-i="0"></og-held><og-held og-i="1"></og-held></svg>',
			parts: [
				{ content: false, html: '<path d="M0 0"/>' },
				{ content: false, html: '<path d="M1 1"/>' }
			]
		});
	});

	it('a self-closed element in a math root has no children to hold: holdContent leaves it, and holds the next one that has', () => {
		expect(hold_out('<math><mi/><mi>x</mi></math>', null, holds('mi'))).toEqual({
			html: '<math><mi/><mi og-hc="0"><og-held og-i="0"></og-held></mi></math>',
			parts: [{ content: true, html: 'x' }]
		});
	});
});

describe('hold_out of a <p> the browser closes for you', () => {
	it("with hold: ['p'], a <p> a block tag closes inside the matched element fails it with rewrite_held_unclosed", () => {
		expect(hold_out('<x-card><p>a<div>b</div></x-card>', holds(['p']), null)).toEqual({
			code: 'rewrite_held_unclosed',
			error: 'the <p> it holds has no end tag of its own'
		});
	});
});

describe('hold_out inside an svg foreignObject', () => {
	it('an HTML end tag there never closes an svg element of its name around the foreignObject: the svg one, left open, fails the element (found by the hold fuzz)', () => {
		expect(
			hold_out(
				'<x-card><svg><x-panel><foreignObject><x-panel></x-panel><x-panel/></foreignObject></x-panel></svg></x-card>',
				holds('x-panel'),
				null
			)
		).toEqual({
			code: 'rewrite_held_unclosed',
			error: 'the <x-panel> it holds has no end tag of its own'
		});
	});
});

describe('hold_out after an svg closes inside its foreignObject', () => {
	it('</svg> there closes the svg as the browser does: a stray </foreignObject> after it changes nothing, and a tag closed on itself stays open', () => {
		expect(
			hold_out(
				'<x-card><svg><foreignObject></svg></foreignObject><x-panel/>a</x-panel></x-card>',
				holds('x-panel'),
				null
			)
		).toEqual({
			html: '<x-card><svg><foreignObject></svg></foreignObject><og-held og-i="0"></og-held></x-card>',
			parts: [{ content: false, html: '<x-panel/>a</x-panel>' }]
		});
	});
});

describe('hold_out of an element its parent’s end tag closes', () => {
	it('an <x-panel/> in HTML that a </b> closes for it fails with rewrite_held_unclosed, even with an </x-panel> later on', () => {
		expect(
			hold_out('<x-card><b><x-panel/></b>c</x-panel></x-card>', holds('x-panel'), null)
		).toEqual({
			code: 'rewrite_held_unclosed',
			error: 'the <x-panel> it holds has no end tag of its own'
		});
	});
});

describe('hold_out of an element the browser closes at the end tag of a formatting element it opened again', () => {
	it('an <x-panel> a </b> closes, where the page left a <b> the browser opens again, fails the element (review 5 H4)', () => {
		const got = hold_out(
			'<p><b>1</p><x-card><x-panel>2</b>3</x-panel></x-card>',
			holds('x-panel'),
			null
		);
		expect(got).toMatchObject({ code: 'rewrite_element_failed' });
		expect((got as { error: string }).error).toContain('</b>');
	});

	it('a held element around a select ends where the browser ends it (review 6 H1)', () => {
		expect(
			hold_out(
				'<x-card><x-held><div><select></div>1</x-held>2</select>3</div>4</x-held>5</x-card>',
				holds('x-held'),
				null
			)
		).toMatchObject({
			parts: [{ html: '<x-held><div><select></div>1</x-held>2</select>3</div>4</x-held>' }]
		});
	});

	it('a held element reads a <form> as the page around it does: ignored where the page keeps a form, opened where it does not', () => {
		const html = '<x-card><x-held>1<form>2</x-held></x-card>';
		expect(hold_out(html, holds('x-held'), null, ['html', 'body'], true)).toMatchObject({
			parts: [{ html: '<x-held>1<form>2</x-held>' }]
		});
		expect(hold_out(html, holds('x-held'), null, ['html', 'body'], false)).toMatchObject({
			code: 'rewrite_held_unclosed'
		});
	});

	it('a held element reads a <select> around it as the page does: an <input> inside closes the select and the element', () => {
		expect(
			hold_out('<x-card><x-held>1</x-held></x-card>', holds('x-held'), null, [
				'html',
				'body',
				'select'
			])
		).toMatchObject({ parts: [{ html: '<x-held>1</x-held>' }] });
		expect(
			hold_out('<x-card><x-held>1<input>2</x-held></x-card>', holds('x-held'), null, [
				'html',
				'body',
				'select'
			])
		).toMatchObject({ code: 'rewrite_held_unclosed' });
	});

	it('a held element a formatting end tag carries out past a block fails the element (review 6 H2)', () => {
		expect(
			hold_out('<x-card><b><x-held>1<div>2</b>3</div>4</x-held>5</x-card>', holds('x-held'), null)
		).toMatchObject({ code: 'rewrite_element_failed' });
	});

	it('a held element open across an <a> adopted past nothing but a block fails the element: the browser rebuilds it', () => {
		expect(
			hold_out('<x-card><x-held><a>1<div>2</a>3</div></x-held></x-card>', holds('x-held'), null)
		).toMatchObject({ code: 'rewrite_element_failed' });
	});

	it('a held element opened after an <a> adopted past nothing but a block is held', () => {
		expect(
			hold_out('<x-card><a>1<div>2</a><x-held>3</x-held></div></x-card>', holds('x-held'), null)
		).toMatchObject({ parts: [{ content: false, html: '<x-held>3</x-held>' }] });
	});

	it('a <b> the page closed itself is not one the browser opens again: the held element is cut at its own end', () => {
		expect(
			hold_out(
				'<p><b>1</b></p><x-card><x-panel>2<b>3</b></x-panel></x-card>',
				holds('x-panel'),
				null
			)
		).toMatchObject({ parts: [{ content: false, html: '<x-panel>2<b>3</b></x-panel>' }] });
	});
});

describe('hold_out where an HTML tag is open inside an svg or math integration point', () => {
	it('the point’s end tag closes nothing, as in the browser, so the element it holds ends at its own end tag (review 7 H1)', () => {
		expect(
			hold_out(
				'<x-card><math><mi><span><x-panel>1</mi>2</x-panel>3</span></mi></math></x-card>',
				holds('x-panel'),
				null
			)
		).toEqual({
			html: '<x-card><math><mi><span><og-held og-i="0"></og-held>3</span></mi></math></x-card>',
			parts: [{ content: false, html: '<x-panel>1</mi>2</x-panel>' }]
		});
	});
});

describe('hold_out after a heading where the browser opened a <b> again', () => {
	it('an <h2> inside the reopened <b> keeps the <h1> open, so the </h1> that closes the held element fails it (review 7 H2)', () => {
		expect(
			hold_out(
				'<x-card><h1><p><b>1</p>2<h2>3</h2><x-panel>4</h1>5</x-panel></x-card>',
				holds('x-panel'),
				null
			)
		).toEqual({
			code: 'rewrite_held_unclosed',
			error: 'the <x-panel> it holds has no end tag of its own'
		});
	});
});

describe('hold_out where svg or math opens inside a <b> the browser opened again', () => {
	it('an end tag for the outer foreignObject stops at the <b> and closes nothing, so the inner mi keeps the held element’s end tags from closing it, and it fails (review 8 H1)', () => {
		const got = hold_out(
			'<x-card><x-held><svg><foreignObject><p><b>1</p><math><mi></foreignObject></svg>2</x-held>3</x-held>4</x-card>',
			holds('x-held'),
			null
		);
		expect(got).toEqual({
			code: 'rewrite_held_unclosed',
			error: 'the <x-held> it holds has no end tag of its own'
		});
	});
});

describe('hold_out where the browser closes svg for an HTML tag', () => {
	it('a tag that breaks out of svg nested in a foreignObject closes the svg elements of the held name it left, so the next end tag of that name closes the held one (found by the hold fuzz)', () => {
		const panel =
			'<x-panel><svg><g><g><foreignObject><svg><foreignObject></svg></foreignObject><x-panel><br></x-panel>';
		expect(
			hold_out(
				`<x-card>${panel}</foreignObject></g></g></svg></x-panel></x-card>`,
				holds('x-panel'),
				null
			)
		).toEqual({
			html: '<x-card><og-held og-i="0"></og-held></foreignObject></g></g></svg></x-panel></x-card>',
			parts: [{ content: false, html: panel }]
		});
	});

	it('an end tag of the held name inside a foreignObject the held element holds is ignored, as the browser ignores it', () => {
		const panel = '<x-panel><svg><foreignObject></x-panel></foreignObject></svg></x-panel>';
		expect(hold_out(`<x-card>${panel}<i></i></x-card>`, holds('x-panel'), null)).toEqual({
			html: '<x-card><og-held og-i="0"></og-held><i></i></x-card>',
			parts: [{ content: false, html: panel }]
		});
	});

	it('the held end tag closes an svg left open inside it, so a tag closed on itself after it is HTML and stays open', () => {
		expect(
			hold_out(
				'<x-card><x-panel><svg></x-panel><x-panel/>b</x-panel></x-card>',
				holds('x-panel'),
				null
			)
		).toEqual({
			html: '<x-card><og-held og-i="0"></og-held><og-held og-i="1"></og-held></x-card>',
			parts: [
				{ content: false, html: '<x-panel><svg></x-panel>' },
				{ content: false, html: '<x-panel/>b</x-panel>' }
			]
		});
	});
});

describe('a test that throws', () => {
	const throws_on_bad = (name: string) => {
		if (name === 'x-bad') throw new Error('boom');
		return false;
	};

	const fails_only_its_element = async (which: 'hold' | 'holdContent') => {
		for (const kind of ['region', 'document'] as const) {
			const seen: RewriteElement[] = [];
			const { pass, chunk, failed } = response([
				{ ...card(seen), hold: undefined, [which]: throws_on_bad }
			]);
			const bad = '<x-card><x-bad>b</x-bad></x-card>';
			const html = `${bad}<x-card><i>ok</i></x-card>`;
			const out =
				kind === 'region' ? await pass.region(html) : (await chunk(doc(island(html)))).html;
			expect(failed.map((f) => [f.code, f.name])).toEqual([['rewrite_element_failed', 'x-card']]);
			expect(failed[0].error).toBe(`its ${which} test threw on <x-bad>: boom`);
			expect(out).toContain(bad);
			expect(out).toContain('og-shadow="card"');
			expect(seen.map((el) => el.html.includes('ok'))).toEqual([true]);
		}
	};

	it('a hold test that throws fails only the element it was asked inside, said as rewrite_element_failed, and the rest of the response renders', async () => {
		await fails_only_its_element('hold');
	});

	it('a holdContent test that throws fails only the element it was asked inside, said as rewrite_element_failed, and the rest of the response renders', async () => {
		await fails_only_its_element('holdContent');
	});

	it('a match test that throws fails only the element it was asked about, with what is inside it, said as rewrite_element_failed', async () => {
		for (const kind of ['region', 'document'] as const) {
			const seen: RewriteElement[] = [];
			const { pass, chunk, failed } = response([
				{
					...card(seen),
					match: (name: string) => {
						if (name === 'x-bad') throw new Error('boom');
						return name === 'x-card';
					}
				}
			]);
			const bad = '<x-bad><x-card>in</x-card></x-bad>';
			const html = `${bad}<x-card>out</x-card>`;
			const out =
				kind === 'region' ? await pass.region(html) : (await chunk(doc(island(html)))).html;
			expect(failed.map((f) => [f.code, f.name])).toEqual([['rewrite_element_failed', 'x-bad']]);
			expect(failed[0].error).toContain('boom');
			expect(out).toContain(bad);
			expect(seen.map((el) => el.html.includes('out'))).toEqual([true]);
		}
	});
});

describe('a match test that throws beside another rewrite', () => {
	it('the rewrite whose test took the element still renders it, and the one whose test threw says so', async () => {
		const seen: RewriteElement[] = [];
		const throws: ElementRewrite = {
			match: () => {
				throw new Error('boom');
			},
			render: (els) => els.map((el) => el.html)
		};
		const { chunk, failed } = response([throws, card(seen)]);
		const out = (await chunk(doc(island('<x-card>a</x-card>')))).html;
		expect(failed.map((f) => [f.code, f.name])).toEqual([['rewrite_element_failed', 'x-card']]);
		expect(seen).toHaveLength(1);
		expect(out).toContain('og-shadow="card"');
	});
});

describe('a held element that never closes', () => {
	it('is never handed to render: the element goes out as ogygia rendered it, said as rewrite_held_unclosed', async () => {
		for (const [html, def, error] of [
			[
				'<x-card><p>a<p>b</p></x-card>',
				{ hold: ['p'] },
				'the <p> it holds has no end tag of its own'
			],
			['<x-card><x-panel/>a</x-card>', {}, 'the <x-panel> it holds has no end tag of its own'],
			[
				'<x-card><p>a<p>b</p></x-card>',
				{ hold: undefined, holdContent: ['p'] },
				'the <p> it holds the content of has no end tag of its own'
			]
		] as const) {
			const seen: RewriteElement[] = [];
			const { pass, failed } = response([{ ...card(seen), ...def }]);
			expect(await pass.region(html)).toBe(html);
			expect(seen).toEqual([]);
			expect(failed).toEqual([{ ok: false, code: 'rewrite_held_unclosed', name: 'x-card', error }]);
		}
	});

	it('an element of the held name closed on itself inside svg does not keep the held one open: it is held whole', async () => {
		const seen: RewriteElement[] = [];
		const { pass, failed } = response([card(seen)]);
		const out = await pass.region(
			'<x-card><x-panel><svg><x-panel/></svg>a</x-panel><b>after</b></x-card>'
		);
		expect(failed).toEqual([]);
		expect(seen[0].html).toContain('<og-held og-i="0"></og-held><b og-c="0.1">after</b>');
		expect(seen[0].html).not.toContain('<svg');
		expect(out).toContain('<svg><x-panel/></svg>a</x-panel><b og-c="0.1">after</b>');
	});

	it('inside an svg foreignObject, HTML rules are back: an element of the held name closed on itself there stays open, as the browser keeps it', async () => {
		for (const [html, part] of [
			[
				'<x-card><x-panel><svg><foreignObject><x-panel/>z</x-panel></foreignObject></svg>a</x-panel><b>after</b></x-card>',
				'<svg><foreignObject><x-panel/>z</x-panel></foreignObject></svg>a</x-panel><b og-c="0.1">after</b>'
			],
			[
				'<x-card><svg><foreignObject><x-panel/>z</x-panel></foreignObject></svg><b>after</b></x-card>',
				'<x-panel/>z</x-panel>'
			]
		] as const) {
			const seen: RewriteElement[] = [];
			const { pass, failed } = response([card(seen)]);
			const out = await pass.region(html);
			expect(failed).toEqual([]);
			expect(seen[0].html).toContain('<og-held og-i="0"></og-held>');
			expect(seen[0].html).not.toContain('z');
			expect(seen[0].html).toContain('after</b>');
			expect(out).toContain(part);
		}
	});

	it('production says rewrite_held_unclosed once per response and element name', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const pass = rewrite_pass([step_of({ ...card(), hold: ['p'] })], event_of(), { dev: false });
		await pass.region('<x-card><p>a<p>b</p></x-card><x-card><p>c<p>d</p></x-card>');
		const said = warn.mock.calls
			.map((c) => String(c[0]))
			.filter((l) => l.includes('rewrite_held_unclosed'));
		expect(said).toHaveLength(1);
		warn.mockRestore();
	});
});

describe('a content mark after a tag closed on itself', () => {
	const box = (before: string) => ({
		...card(undefined, (h) => h.replace('<og-held og-i="0">', `${before}<og-held og-i="0">`)),
		hold: undefined,
		holdContent: ['x-panel']
	});

	it('in HTML sits inside that tag to a browser: the content goes back at its holder’s start instead', async () => {
		const out = await response([box('<span class="gap"/>')]).pass.region(
			'<x-card><x-panel><b>held</b></x-panel></x-card>'
		);
		expect(out).toContain('<x-panel og-c="0.0"><b>held</b><span class="gap"/></x-panel>');
	});

	it('in svg is closed, so the mark is still its holder’s child: the content goes in its place', async () => {
		const out = await response([box('<svg><path/></svg>')]).pass.region(
			'<x-card><x-panel><b>held</b></x-panel></x-card>'
		);
		expect(out).toContain('<x-panel og-c="0.0"><svg><path/></svg><b>held</b></x-panel>');
	});
});

describe('hold_in with a self-closed mark', () => {
	it('a held content mark after a self-closed held mark in its holder goes back in place, not to the holder start (review thread on hold_in)', () => {
		const parts = [
			{ content: true, html: 'C' },
			{ content: false, html: '<x-panel>p</x-panel>' }
		];
		expect(
			hold_in('<x-card og-hc="0">A<og-held og-i="1"/>B<og-held og-i="0"/>D</x-card>', parts)
		).toEqual({ ok: true, html: '<x-card>A<x-panel>p</x-panel>BCD</x-card>' });
	});
});
