import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import {
	call_render,
	Outside,
	RESTORE_CALL_FULL,
	RESTORER_SCRIPT,
	restore_call,
	rewrite_pass,
	step_of,
	type Failure
} from '../src/pass.ts';
import { Context } from '../src/scan.ts';
import { rewrite } from '../src/index.ts';
import type {
	ElementRewrite,
	PageRewrite,
	RewriteContext,
	RewriteElement,
	RewriteResult
} from '../src/types.ts';
import { fake_scoped } from './fixtures/fake-scoped-render.ts';

const event_of = (signal?: AbortSignal) => {
	const request = new Request('http://x/p', signal ? { signal } : undefined);
	return { request, url: new URL(request.url) } as RequestEvent;
};
const island = (inner: string) =>
	`<ogygia-region entry="./a.js" data-og-fp="f1">${inner}</ogygia-region>`;
const doc = (body: string) =>
	`<!doctype html><html><head><title>t</title></head><body>${body}</body></html>`;
const SHEET = { key: 'demo-card.shadow', css: 'b{color:red}', scope: 'shadow' as const };

function scoped(seen?: RewriteElement[][]): ElementRewrite {
	return {
		match: 'demo-',
		render(elements) {
			seen?.push([...elements]);
			return elements.map((el) => ({ html: fake_scoped(el.html), sheets: [SHEET] }));
		}
	};
}

type Page = { csr?: boolean; answer?: boolean; head?: boolean; body?: boolean; done?: boolean };
function chunked(defs: (ElementRewrite | PageRewrite)[], event = event_of()) {
	const failed: Failure[] = [];
	const pass = rewrite_pass(defs.map(step_of), event, {
		dev: false,
		failed: (f) => failed.push(f)
	});
	const chunk = (html: string, p: Page = {}) =>
		pass.document(html, {
			csr: p.csr ?? false,
			answer: p.answer ?? false,
			head: p.head ?? html.includes('</head>'),
			body: p.body ?? html.includes('</body>'),
			done: p.done ?? true
		});
	return { pass, chunk, failed };
}

describe('element rewrites: what goes to render', () => {
	it('a matched element written in upper case, with an upper-case attribute and end tag, goes to render, alone in its chunk or beside one in lower case, and by a list of names in any case (#2814)', async () => {
		for (const [match, body] of [
			['demo-', '<DEMO-CARD>a</DEMO-CARD>'],
			['demo-', '<DEMO-CARD TITLE="t">a</DEMO-CARD>'],
			['demo-', '<Demo-Card>a</Demo-Card><demo-card>b</demo-card>'],
			[['DEMO-CARD'], '<demo-CARD>a</demo-CARD>']
		] as const) {
			const seen: RewriteElement[][] = [];
			const { chunk, failed } = chunked([{ ...scoped(seen), match }]);
			await chunk(doc(body));
			expect(
				seen.flat().map((el) => el.name),
				body
			).toEqual(body.includes('<demo-card>') ? ['demo-card', 'demo-card'] : ['demo-card']);
			expect(failed, body).toEqual([]);
		}
	});

	it('only the outermost match goes, with marks numbered from 0, and equal elements render once', async () => {
		const seen: RewriteElement[][] = [];
		const { chunk } = chunked([scoped(seen)]);
		const card = '<demo-card class="own"><i>ok</i><demo-link>l</demo-link></demo-card>';
		await chunk(doc(island(card + card)));
		expect(seen).toHaveLength(1);
		expect(seen[0]).toHaveLength(1);
		expect(seen[0][0].name).toBe('demo-card');
		expect(seen[0][0].restored).toBe(true);
		expect(seen[0][0].html.startsWith('<demo-card og-h="0" class="own">')).toBe(true);
		expect(seen[0][0].html).toContain('og-h="1"');
	});

	it('an element after page markup the browser may read differently from ogygia, around svg, is not rendered: it fails, said with the construct and where it is', async () => {
		const seen: RewriteElement[][] = [];
		const { chunk, failed } = chunked([scoped(seen)]);
		const before = '<demo-card>a</demo-card>';
		const after = '<demo-card>b</demo-card>';
		const out = await chunk(doc(island(`${before}<p><b>x</p><svg></b></svg>${after}`)));
		expect(seen.flat().map((el) => el.html.includes('>a<'))).toEqual([true]);
		expect(out.html).toContain(after);
		expect(failed.map((f) => [f.code, f.name, f.error])).toEqual([
			[
				'rewrite_element_failed',
				'demo-card',
				'the browser may read the page around it differently from ogygia, at "…o-card>a</demo-card><p><b>x</p><svg></b>": the browser closes a <b> it opened again, before </b>'
			]
		]);
	});

	/** What each demo-card in `body` sends to render, its marks taken off, then each that failed. */
	async function ends(body: string): Promise<string[]> {
		const seen: RewriteElement[][] = [];
		const { chunk, failed } = chunked([scoped(seen)]);
		await chunk(doc(island(body)));
		return [
			...seen.flat().map((el) => el.html.replace(/ og-[a-z]+="[^"]*"|<!--og-[^>]*-->/g, '')),
			...failed.map((f) => `${f.code} ${f.name}`)
		];
	}

	it('a matched tag the contested walk reads as an svg element, which the browser reads as HTML, fails instead of going out unsaid (found by the browser oracle fuzz)', async () => {
		expect(await ends('<p><b>x</p><svg></b><demo-card>1</demo-card>')).toEqual([
			'rewrite_element_failed demo-card'
		]);
	});

	it('an end tag like </desc>, </title> or </mi> with an HTML tag open inside it closes nothing, as in the browser, so the element ends at its own end tag, and its render, which holds that ignored end tag, fails (review 7 H1)', async () => {
		expect(
			await ends(
				'<demo-card><svg><desc><span>1</desc></svg>2</demo-card>3</span></desc></svg></demo-card>4'
			)
		).toEqual([
			'<demo-card><svg><desc><span>1</desc></svg>2</demo-card>3</span></desc></svg></demo-card>',
			'rewrite_element_failed demo-card'
		]);
		expect(
			await ends('<demo-card><math><mi><b>1</mi></math>2</demo-card>3</b></mi></math></demo-card>4')
		).toEqual([
			'<demo-card><math><mi><b>1</mi></math>2</demo-card>3</b></mi></math></demo-card>',
			'rewrite_element_failed demo-card'
		]);
	});

	it('an element around a reopened <b> that holds an inline svg with a desc does not end at the foreignObject’s end tag: the inner desc keeps both its end tags from closing it, so it fails (review 8 H1)', async () => {
		const got = await ends(
			'<demo-card><svg><foreignObject><p><b>1</p><svg><desc></foreignObject></svg>2</demo-card>3</demo-card>'
		);
		expect(got).toEqual(['rewrite_element_split demo-card']);
	});

	it('a <b> the browser opens again after </p> is the current element for the next heading, so an <h2> does not close the <h1> around it, and the element ends at its own end tag; its render, which holds an end tag the <h1> ignores, fails (review 7 H2)', async () => {
		expect(
			await ends('<demo-card><h1><p><b>1</p>2<h2>3</h2>4</demo-card>5</h1>6</demo-card>7')
		).toEqual([
			'<demo-card><h1><p><b>1</p>2<h2>3</h2>4</demo-card>5</h1>6</demo-card>',
			'rewrite_element_failed demo-card'
		]);
	});

	it('an element whose select an <input>, a <select>, an <option> or a </select> closes ends where the browser ends it (review 6 H1)', async () => {
		const cases: [string, string[]][] = [
			[
				'<demo-card><select><input></demo-card>1</select>2</demo-card>',
				['<demo-card><select><input></demo-card>']
			],
			[
				'<demo-card><select><div></select>1</demo-card>2</div></select>3</demo-card>',
				['<demo-card><select><div></select>1</demo-card>']
			],
			[
				'<demo-card><div><select></div>1</demo-card>2</select>3</div>4</demo-card>',
				[
					'<demo-card><div><select></div>1</demo-card>2</select>3</div>4</demo-card>',
					// (its own </div> closes nothing, so its render, the same markup, fails)
					'rewrite_element_failed demo-card'
				]
			],
			[
				'<demo-card><select><select></demo-card>1</select></select>2</demo-card>',
				['<demo-card><select><select></demo-card>']
			],
			[
				'<select><demo-card>1<option><p>2<option>3</demo-card>4</p>5</option>6</demo-card></select>',
				[
					'<demo-card>1<option><p>2<option>3</demo-card>',
					// (its render, read outside the select, leaves the <p> open, so it fails)
					'rewrite_element_failed demo-card'
				]
			],
			[
				'<select><demo-card>1<optgroup><p>2<hr>3</demo-card>4</p>5</demo-card></select>',
				['<demo-card>1<optgroup><p>2<hr>3</demo-card>']
			]
		];
		for (const [body, end] of cases) expect(await ends(body), body).toEqual(end);
	});

	it('an element a formatting end tag carries out past a block is not rendered: it fails (adoption agency, review 6 H2)', async () => {
		for (const body of [
			'<b><demo-card>1<div>2</b>3</div>4</demo-card>',
			'<a><demo-card>1<div><a>2</demo-card>3</div>4</demo-card>'
		])
			expect(await ends(body), body).toEqual(['rewrite_element_failed demo-card']);
	});

	it('a <form> the browser ignores because an earlier form was closed early does not keep a later element open (review 6 H2)', async () => {
		const body = '<div><form></div><demo-card>1<form>2</demo-card>3</form>4</demo-card>';
		expect(await ends(body)).toEqual(['<demo-card>1<form>2</demo-card>']);
	});

	it('a host the page owns that loses its plan where the walk is unsure says rewrite_host_unplanned (review 12 MEDIUM)', async () => {
		const { chunk, failed } = chunked([{ page: (html: string) => html }]);
		await chunk(doc(island('<table><span>A</span><demo-card>a</demo-card></table>')));
		expect(failed.map((f) => `${f.code} ${f.name}`)).toEqual(['rewrite_host_unplanned demo-card']);
		expect(await ends('<demo-card><x-y><b>A</x-y>B</demo-card>')).toEqual([
			'<demo-card><x-y><b>A</x-y>B</demo-card>',
			'rewrite_host_unplanned demo-card',
			'rewrite_host_unplanned x-y'
		]);
		const quiet = chunked([{ page: (html: string) => html }]);
		await quiet.chunk(doc(island('<table><input type="hidden"></table><demo-card>a</demo-card>')));
		expect(quiet.failed).toEqual([]);
	});

	it('an element in a table, which the browser moves before the table, is not rendered (review 6 H2, review 11 H2)', async () => {
		const body = '<table><demo-card>1<form>2</demo-card>3</form>4</demo-card></table>';
		expect(await ends(body)).toEqual(['rewrite_element_failed demo-card']);
	});

	it('a </form> with elements open inside the form takes the form out, so the element around it ends at its own end tag (review 6 H2)', async () => {
		const body = '<demo-card><form><span>1</form>2</demo-card>3</span>4</demo-card>';
		expect(await ends(body)).toEqual(['<demo-card><form><span>1</form>2</demo-card>']);
		expect(await ends('<demo-card><form><p>1</form>2</demo-card>')).toEqual([
			'<demo-card><form><p>1</form>2</demo-card>'
		]);
	});

	it('an element the browser closes at the end tag of a formatting element it opened again is not rendered, and nor is any element after it: the model no longer holds the elements the browser holds (review 5 H4, review 6 H2)', async () => {
		const seen: RewriteElement[][] = [];
		const { chunk, failed } = chunked([scoped(seen)]);
		const broken = '<demo-card>2</b>3</demo-card>';
		const after = '<demo-card>ok</demo-card>';
		const out = await chunk(doc(island(`<p><b>1</p>${broken}${after}`)));
		expect(seen.flat()).toEqual([]);
		expect(out.html).toContain(broken);
		expect(out.html).toContain(after);
		expect(failed.map((f) => [f.code, f.name])).toEqual([
			['rewrite_element_failed', 'demo-card'],
			['rewrite_element_failed', 'demo-card']
		]);
		expect(failed[0].error).toContain('</b>');
	});

	it('the ids of a response keep counting past each element, so marks never collide', async () => {
		const { chunk } = chunked([scoped()]);
		const out = await chunk(doc(island('<demo-card>a</demo-card><demo-card>b</demo-card>')));
		expect(out.html).toContain('og-h="0"');
		expect(out.html).toContain('og-h="1"');
	});

	it('text that spells a mark is text: moving ids never touches it, and render sees it as written (found by the fuzz)', async () => {
		const seen: RewriteElement[][] = [];
		const { chunk } = chunked([scoped(seen)]);
		const text = 'see og-h="0" and og-c="0.1"';
		const out = await chunk(
			doc(`<demo-card>a</demo-card><demo-card title='og-h="0"'>${text}</demo-card>`)
		);
		expect(seen[0][1].html).toContain(text);
		expect(seen[0][1].html).toContain(`title='og-h="0"'`);
		expect(out.html).toContain(text);
		expect(out.html).toContain(`title='og-h="0"'`);
	});

	it('a page with no match goes out byte for byte, render is never called, and no restorer ships', async () => {
		const render = vi.fn(() => []);
		const { chunk } = chunked([{ match: 'demo-', render }]);
		const page = doc(island('<p>no custom elements</p><x-other>x</x-other>'));
		expect(await chunk(page)).toEqual({ html: page, head: '', body: '' });
		expect(render).not.toHaveBeenCalled();
	});

	it('a render the page around its element would restructure goes out as a stand-in: a <div> in the page’s <p>, an <a> in the page’s <a> (the restore lab e2e)', async () => {
		const { chunk } = chunked([scoped()]);
		const out = await chunk(
			doc(
				island(
					'<p>Buy <demo-card>now</demo-card></p> <a href="#x"><demo-link>Go</demo-link></a><div><demo-card>block</demo-card></div>'
				)
			)
		);
		expect(out.html).toContain('<og-as class="card sc-demo-card" tag="div"');
		expect(out.html).toContain('tag="a"');
		expect(out.html.match(/<og-as /g)).toHaveLength(2);
		expect(out.head).toContain('og-stand-ins');
	});

	it('a custom element outside Svelte-owned markup is rendered, not restored', async () => {
		const seen: RewriteElement[][] = [];
		const { chunk } = chunked([scoped(seen)]);
		const out = await chunk(doc('<demo-card>server</demo-card>'));
		expect(seen[0][0].restored).toBe(false);
		expect(out.html).toContain('Card title');
		expect(out.html).not.toContain('og-h');
		expect(out.body).toBe('');
		expect(out.head).toContain('ogygia-first-load');
	});

	it('the context carries kind, csr, url, event, id and a signal that fires when the request is cancelled', async () => {
		let got: RewriteContext | null = null;
		const ac = new AbortController();
		const event = event_of(ac.signal);
		const { chunk } = chunked(
			[
				{
					match: ['demo-card'],
					render(els, ctx) {
						got = ctx;
						return els.map((e) => e.html);
					}
				}
			],
			event
		);
		await chunk(doc('<demo-card>a</demo-card>'), { csr: true });
		expect(got).toEqual({
			kind: 'document',
			csr: true,
			url: event.url,
			event,
			signal: expect.any(AbortSignal),
			id: expect.any(Function)
		});
		expect(got!.signal.aborted).toBe(false);
		ac.abort();
		expect(got!.signal.aborted).toBe(true);
	});
});

describe('element rewrites: the restore', () => {
	it('a page rewrite that saw </body> in an earlier chunk puts the restorer in the body slot of the whole page it sends at the end (#2548)', async () => {
		const { chunk } = chunked([scoped(), { page: (html: string) => html }]);
		const first = await chunk(doc(island('<demo-card>a</demo-card>')), { done: false });
		expect(first).toEqual({ html: '', head: '', body: '' });
		const last = await chunk('\n', { body: false, done: true });
		expect(last.body).toBe(RESTORER_SCRIPT);
		expect(last.html).not.toContain(RESTORER_SCRIPT);
	});

	it('the chunk that restored something carries the restorer before </body>; its sheets go to the head', async () => {
		const { chunk } = chunked([scoped()]);
		const out = await chunk(doc(island('<demo-card>a</demo-card>')));
		expect(out.body).toBe(RESTORER_SCRIPT);
		expect(out.head).toBe(
			'<template data-og-head="demo-card.shadow" data-og-owner="f1"><style>b{color:red}</style></template>'
		);
		expect(out.html).toContain('og-shadow="demo-card.shadow"');
	});

	it('a later chunk: its sheet inline at first use, once per key, and one restore call at its end', async () => {
		const { chunk } = chunked([scoped()]);
		await chunk(doc(island('<demo-card>a</demo-card>')), { done: false });
		const later = await chunk(island('<demo-card>b</demo-card><demo-card>c</demo-card>'));
		expect(later.head).toBe('');
		expect(later.body).toBe('');
		expect(later.html.split('data-og-head="demo-card.shadow"')).toHaveLength(1);
		expect(later.html.endsWith(restore_call(2))).toBe(true);
		const fresh = chunked([scoped()]);
		await fresh.chunk(doc('<p>x</p>'), { done: false });
		const first = await fresh.chunk(island('<demo-card>b</demo-card>'));
		expect(first.html.indexOf('data-og-head="demo-card.shadow"')).toBeLessThan(
			first.html.indexOf('<demo-card')
		);
		expect(first.html.endsWith(RESTORER_SCRIPT)).toBe(true);
	});

	it("a later chunk's host inside a declarative shadow root the page opened, in that chunk or an earlier one, gets the restore call that enters every root (found by the rewrite sim)", async () => {
		const shadow = '<template shadowrootmode="open">';
		const around = chunked([scoped()]);
		await around.chunk(doc(island('<demo-card>a</demo-card>')), { done: false });
		const here = await around.chunk(
			island(`<div>${shadow}<demo-card>b</demo-card></template></div>`)
		);
		expect(here.html.endsWith(RESTORE_CALL_FULL)).toBe(true);
		const earlier = chunked([scoped()]);
		await earlier.chunk(doc(island('<demo-card>a</demo-card>')), { done: false });
		await earlier.chunk(`<ogygia-region entry="./a.js"><div>${shadow}`, { done: false });
		const later = await earlier.chunk('<demo-card>b</demo-card></template></div></ogygia-region>');
		expect(later.html.endsWith(RESTORE_CALL_FULL)).toBe(true);
		const flat = chunked([scoped()]);
		await flat.chunk(doc(island('<demo-card>a</demo-card>')), { done: false });
		const none = await flat.chunk(
			island('<div><template><demo-card>b</demo-card></template></div>')
		);
		expect(none.html).not.toContain('__og_restore(');
	});

	it('a host in a template the browser keeps inert, a plain one, one with a mode it does not know, a second on one host or one on a host that takes no shadow root, renders with no marks, and the page calls no restore for it (#2529)', async () => {
		const inert = [
			'<div><template><demo-card>b</demo-card></template></div>',
			'<div><template shadowrootmode="bogus"><demo-card>b</demo-card></template></div>',
			'<div><template shadowrootmode=""><demo-card>b</demo-card></template></div>',
			'<div><template shadowrootmode="open"></template><template shadowrootmode="open"><demo-card>b</demo-card></template></div>',
			'<a href="/"><template shadowrootmode="open"><demo-card>b</demo-card></template></a>',
			'<div><template><div><template shadowrootmode="open"><demo-card>b</demo-card></template></div></template></div>'
		];
		for (const body of inert) {
			const { chunk } = chunked([scoped()]);
			await chunk(doc(island('<demo-card>a</demo-card>')), { done: false });
			const out = await chunk(island(body));
			expect(out.html, body).toContain('sc-demo-card');
			expect(out.html.match(/ og-[a-z]+=|<!--og-/g), body).toBeNull();
			expect(out.html, body).not.toContain('__og_restore(');
		}
	});

	it('a host in a shadow root template on an element whose name starts with a letter and has a dash, though the spec’s old name rule refuses it, keeps its marks: newer engines attach that root, and a mark left in an engine that does not is inert (#2529)', async () => {
		for (const name of ['x-a!', 'x-a$b', 'x-a:b', 'x-a~']) {
			const body = `<${name}><template shadowrootmode="open"><demo-card>b</demo-card></template></${name}>`;
			const { chunk } = chunked([scoped()]);
			await chunk(doc(island('<demo-card>a</demo-card>')), { done: false });
			const out = await chunk(island(body));
			expect(out.html, body).toContain('<demo-card og-h="');
			expect(out.html.endsWith(RESTORE_CALL_FULL), body).toBe(true);
		}
	});

	it('a shadow root template on an element whose name is a reserved one keeps no marks (#2529)', async () => {
		for (const name of ['font-face', 'missing-glyph', 'annotation-xml']) {
			const body = `<div><${name}><template shadowrootmode="open"><demo-card>b</demo-card></template></${name}></div>`;
			const { chunk } = chunked([scoped()]);
			await chunk(doc(island('<demo-card>a</demo-card>')), { done: false });
			const out = await chunk(island(body));
			expect(out.html.match(/ og-[a-z]+=|<!--og-/g), body).toBeNull();
		}
	});

	it('a host in a shadow root the browser attaches, a mode in any case or closed, on a custom element or after text, keeps its marks and enters the root (#2529)', async () => {
		const live = [
			'<div><template shadowrootmode="OPEN"><demo-card>b</demo-card></template></div>',
			'<div><template shadowrootmode="closed"><demo-card>b</demo-card></template></div>',
			'<x-host><template shadowrootmode="open"><demo-card>b</demo-card></template></x-host>',
			'<div>t<template shadowrootmode="open"><demo-card>b</demo-card></template></div>'
		];
		for (const body of live) {
			const { chunk } = chunked([scoped()]);
			await chunk(doc(island('<demo-card>a</demo-card>')), { done: false });
			const out = await chunk(island(body));
			expect(out.html, body).toContain('<demo-card og-h="');
			expect(out.html.endsWith(RESTORE_CALL_FULL), body).toBe(true);
		}
	});

	it('a host after </body> of a Kit-hydrated page is not Svelte’s: it keeps no marks, chunk by chunk and read whole, and the region’s host keeps its plan (#2544)', async () => {
		const page = `<!doctype html><html><head></head><body>${island('<demo-card>a</demo-card>')}</body><template shadowrootmode="open"><demo-card>b</demo-card></template><x-tail><demo-card>c</demo-card></x-tail></html>`;
		for (const defs of [[scoped()], [scoped(), { page: (html: string) => html }]]) {
			const { chunk } = chunked(defs);
			const out = await chunk(page, { csr: true });
			const tail = out.html.slice(out.html.indexOf('</body>'));
			expect(tail, String(defs.length)).toContain('sc-demo-card');
			expect(tail.match(/ og-[a-z]+=|<!--og-/g), String(defs.length)).toBeNull();
			expect(out.html, String(defs.length)).toContain('<demo-card og-h="0"');
		}
	});

	it.each([
		[
			'between </body> and the template, and inside the template',
			[
				`<!doctype html><html><head></head><body><div>${island('<demo-card>a</demo-card>')}</div></body>`,
				'<template shadowrootmode="open">',
				'<demo-card>b</demo-card></template></html>'
			]
		],
		[
			'inside </body>',
			[
				`<!doctype html><html><head></head><body><div>${island('<demo-card>a</demo-card>')}</div></bo`,
				'dy><template shadowrootmode="open"><demo-card>b</demo-card></template></html>'
			]
		]
	])(
		'a host after </body> of a Kit-hydrated page streamed in chunks cut %s keeps no marks, and the region’s host keeps its plan (#2544)',
		async (_, parts) => {
			const { chunk } = chunked([scoped()]);
			let html = '';
			for (let i = 0; i < parts.length; i++)
				html += (await chunk(parts[i], { csr: true, done: i === parts.length - 1 })).html;
			const at = html.indexOf('<template shadowrootmode');
			expect(html.slice(at), html).toContain('sc-demo-card');
			expect(html.slice(at).match(/ og-[a-z]+=|<!--og-/g), html).toBeNull();
			expect(html).toContain('<demo-card og-h="0"');
		}
	);

	it.each([
		['a template', '<div><template></body></template><demo-card>a</demo-card></div>'],
		['a table cell', '<table><tr><td></body><demo-card>a</demo-card></td></tr></table>']
	])(
		'a </body> inside %s does not end the body: the card after it on a Kit-hydrated page keeps its plan, read whole and chunk by chunk (#2544)',
		async (_, inner) => {
			const page = `<!doctype html><html><head></head><body>${inner}</body></html>`;
			const cut = page.indexOf('</body>') + 7;
			const runs: [string, (ElementRewrite | PageRewrite)[], string[]][] = [
				['whole', [scoped(), { page: (html: string) => html }], [page]],
				['one chunk', [scoped()], [page]],
				['cut after the inner </body>', [scoped()], [page.slice(0, cut), page.slice(cut)]]
			];
			for (const [how, defs, parts] of runs) {
				const { chunk } = chunked(defs);
				let html = '';
				for (let i = 0; i < parts.length; i++)
					html += (await chunk(parts[i], { csr: true, done: i === parts.length - 1 })).html;
				expect(html, how).toContain('<demo-card og-h="0"');
			}
		}
	);

	it('a chunk that starts in the rest of an element whose start tag the last chunk cut and ends inside another says both split (#2815)', async () => {
		const { chunk, failed } = chunked([scoped()]);
		await chunk('<!doctype html><html><head></head><body><p><', { done: false });
		await chunk('demo-a>a</demo-a><demo-b>b', { done: false });
		await chunk('</demo-b></body></html>');
		expect(failed.map((f) => `${f.code} ${f.name}`).sort()).toEqual([
			'rewrite_element_split demo-a',
			'rewrite_element_split demo-b'
		]);
	});

	it('a host whose own root comes in the next chunk is said as split and left as written; the host in that root renders with its plan (#2544)', async () => {
		const { chunk, failed } = chunked([scoped()]);
		const head = `<!doctype html><html><head></head><body><ogygia-region entry="./a.js" data-og-fp="f1"><demo-card>`;
		const first = await chunk(head, { done: false });
		const rest = await chunk(
			'<template shadowrootmode="open"><demo-card>b</demo-card></template></demo-card></ogygia-region></body></html>'
		);
		expect(failed.map((f) => `${f.code} ${f.name}`)).toEqual(['rewrite_element_split demo-card']);
		expect(first.html).toBe(head);
		expect(rest.html).toMatch(/^<template shadowrootmode="open"><demo-card og-h="0"/);
	});

	it('a restore that waits because its chunk ended inside a tag goes out with the next chunk’s as one call that counts both (#2432)', async () => {
		const { chunk } = chunked([scoped()]);
		await chunk(doc(island('<demo-card>a</demo-card>')).replace('</body></html>', ''), {
			done: false
		});
		const cut = await chunk(`${island('<demo-card>b</demo-card>')}<p title="x`, { done: false });
		expect(cut.html).not.toContain('__og_restore(');
		const next = await chunk(`">x</p>${island('<demo-card>c</demo-card>')}`, { done: false });
		expect(next.html.match(/__og_restore\(/g)).toHaveLength(1);
		expect(next.html.endsWith(restore_call(2))).toBe(true);
	});

	it('a later chunk’s restore counts its stand-ins with its hosts (#2432)', async () => {
		const { chunk } = chunked([scoped()]);
		await chunk(doc(island('<demo-card>a</demo-card>')).replace('</body></html>', ''), {
			done: false
		});
		const out = await chunk(island('<p>Buy <demo-card>now</demo-card></p>'), { done: false });
		expect(out.html.match(/<og-as /g)).toHaveLength(1);
		expect(out.html.endsWith(restore_call(2))).toBe(true);
	});

	it("a later chunk's host in a table gets the short call, fostered or not: the restorer reads the whole page itself when its mark stands in a table", async () => {
		const call = async (inside: string) => {
			const s = chunked([scoped()]);
			await s.chunk(doc(island('<demo-card>a</demo-card>')), { done: false });
			await s.chunk('<table><tbody><tr><td>x</td></tr>', { done: false });
			const out = await s.chunk(`${inside}</tbody></table>`);
			return out.html.endsWith(RESTORE_CALL_FULL) ? 'full' : 'short';
		};
		expect(await call(`<div>${island('<demo-card>b</demo-card>')}</div>`)).toBe('short');
		expect(await call(`<tr><td>${island('<demo-card>b</demo-card>')}</td></tr>`)).toBe('short');
	});

	it('a chunk that ends inside a region or a tag carries no script: the restore waits for a chunk that ends where one may go', async () => {
		const { chunk } = chunked([scoped()]);
		await chunk(doc('<p>x</p>').replace('</body></html>', ''), { done: false });
		const open = '<ogygia-region entry="./a.js"><demo-card>a</demo-card>';
		const inside = await chunk(open, { done: false });
		expect(inside.html).not.toContain('<script');
		const mid = await chunk('</ogygia-region><p title="x', { done: false });
		expect(mid.html).not.toContain('<script');
		const after = await chunk('">y</p>', { done: false });
		expect(after.html).toBe(`">y</p>${RESTORER_SCRIPT}`);
	});

	for (const at of ['<ogygia-region entry', '<ogygia-region', '<'])
		it(`a region whose start tag is cut by a chunk boundary (after "${at}") still owns its elements (found by the rewrite sim)`, async () => {
			const seen: RewriteElement[][] = [];
			const { chunk } = chunked([scoped(seen)]);
			const shell = doc('').replace('</body></html>', '');
			const page = `${shell}${island('<demo-card>a</demo-card>')}</body></html>`;
			const cut = shell.length + at.length;
			await chunk(page.slice(0, cut), { done: false });
			await chunk(page.slice(cut));
			expect(seen.flat().map((e) => e.restored)).toEqual([true]);
		});

	for (const [match, at] of [
		['demo-', '<'],
		['demo-', '<dem'],
		[['demo-card'], '<demo-ca'],
		[(name: string) => name === 'demo-card', '<demo'],
		[(name: string) => name === 'demo-card', '<demo-']
	] as const)
		it(`a matched element whose start tag a chunk boundary cuts (after "${at}", in a chunk with no match before it) is said as split, as one its chunk ends inside (found by the rewrite sim)`, async () => {
			const seen: RewriteElement[][] = [];
			const { chunk, failed } = chunked([{ ...scoped(seen), match }]);
			const shell = doc('').replace('</body></html>', '');
			const page = `${shell}<div><demo-card>a</demo-card></div></body></html>`;
			const cut = shell.length + '<div>'.length + at.length;
			const first = await chunk(page.slice(0, cut), { done: false });
			const second = await chunk(page.slice(cut));
			expect(first.html + second.html).toBe(page);
			expect(seen).toEqual([]);
			expect(failed.map((f) => `${f.code} ${f.name}`)).toEqual(['rewrite_element_split demo-card']);
		});

	it('a match test that throws on an element a chunk boundary cuts says rewrite_element_failed with its reason, not only the dev-time split', async () => {
		for (const at of ['<demo-card>a', '<demo-ca']) {
			const { chunk, failed } = chunked([
				{
					...scoped(),
					match: (name: string) => {
						if (name === 'demo-card') throw new Error('boom');
						return false;
					}
				}
			]);
			const shell = doc('').replace('</body></html>', '');
			const page = `${shell}<div><demo-card>a</demo-card></div></body></html>`;
			const cut = shell.length + '<div>'.length + at.length;
			const first = await chunk(page.slice(0, cut), { done: false });
			const second = await chunk(page.slice(cut));
			expect(first.html + second.html).toBe(page);
			expect(failed).toEqual([
				{
					ok: false,
					code: 'rewrite_element_failed',
					name: 'demo-card',
					error: 'its match test threw on <demo-card>: boom'
				}
			]);
		}
	});

	it('a chunk-1 meta or sheet never lands inside an island: the first-load mark goes before the element it is for (found by the rewrite sim)', async () => {
		const { chunk } = chunked([scoped()]);
		await chunk(doc('').replace('</body></html>', ''), { done: false });
		const out = await chunk(
			`${island('<demo-card>a</demo-card>')}<div><demo-card>b</demo-card></div>`
		);
		const meta = out.html.indexOf('ogygia-first-load');
		expect(meta).toBeGreaterThan(out.html.indexOf('</ogygia-region>'));
	});

	it('with the head closed, the first-load meta for an element in a declarative shadow root goes right after its template closes, where the document has it', async () => {
		const { chunk } = chunked([scoped()]);
		await chunk(doc('').replace('</body></html>', ''), { done: false });
		const out = await chunk(
			'<div><template shadowrootmode="open"><demo-card>a</demo-card></template><p>p</p></div>',
			{
				done: false
			}
		);
		const closed = out.html.indexOf('</template>') + '</template>'.length;
		expect(out.html.slice(closed).startsWith('<meta name="ogygia-first-load">')).toBe(true);
	});

	it('with the head closed, the stand-in style for an element in a template goes right after the template closes, where the document has it', async () => {
		const { chunk } = chunked([scoped()]);
		await chunk(doc('').replace('</body></html>', ''), { done: false });
		const out = await chunk(
			`${island('<template><p>Buy <demo-card>now</demo-card></p></template><p>p</p>')}`,
			{ done: false }
		);
		expect(out.html).toContain('<og-as ');
		const closed = out.html.indexOf('</template>') + '</template>'.length;
		expect(out.html.slice(closed).startsWith('<style data-og-stand-ins')).toBe(true);
	});

	it('the last chunk carries a restore still waiting, wherever it ends', async () => {
		const { chunk } = chunked([scoped()]);
		await chunk(doc('<p>x</p>').replace('</body></html>', ''), { done: false });
		await chunk('<ogygia-region entry="./a.js"><demo-card>a</demo-card>', { done: false });
		const last = await chunk('</ogygia-region><p title="x');
		expect(last.html.endsWith(RESTORER_SCRIPT)).toBe(true);
	});

	it('an element split across chunks goes out unrendered, said once, and the rest is read after it', async () => {
		const render = vi.fn((els: readonly RewriteElement[]) => els.map((e) => fake_scoped(e.html)));
		const { chunk, failed } = chunked([{ match: 'demo-', render }]);
		const head = doc('').replace('</body></html>', '');
		const one = await chunk(`${head}<demo-card>a <b>`, { done: false });
		expect(one.html).toBe(`${head}<demo-card>a <b>`);
		const two = await chunk('half</b></demo-card><demo-card>whole</demo-card>');
		expect(two.html.startsWith('half</b></demo-card>')).toBe(true);
		expect(two.html).toContain('whole</slot>');
		expect(render).toHaveBeenCalledTimes(1);
		expect(failed).toEqual([
			{ ok: false, code: 'rewrite_element_split', name: 'demo-card', error: expect.any(String) }
		]);
	});
});

describe('element rewrites: failures cost only the element', () => {
	let said: unknown[][];
	beforeEach(() => {
		said = [];
		vi.spyOn(console, 'warn').mockImplementation((...a) => said.push(a));
	});
	afterEach(() => vi.restoreAllMocks());

	const page = doc(island('<demo-card>good</demo-card><demo-link>bad</demo-link>'));
	const picky = (bad: (el: RewriteElement) => unknown): ElementRewrite => ({
		match: 'demo-',
		render(els) {
			if (els.length > 1) throw new Error('batch down');
			return els.map((el) =>
				el.name === 'demo-link' ? (bad(el) as RewriteResult) : fake_scoped(el.html)
			);
		}
	});

	for (const [what, bad, code] of [
		[
			'throws',
			() => {
				throw new Error('boom');
			},
			'rewrite_element_failed'
		],
		['returns no html', () => ({ sheets: [] }), 'rewrite_element_failed'],
		['returns html that does not close', () => '<demo-link><div>', 'rewrite_element_failed'],
		[
			'drops the marks',
			(el: RewriteElement) => el.html.replace(/ og-[a-z]+="[^"]*"/g, ''),
			'rewrite_marks_lost'
		],
		[
			'returns a bad sheet',
			() => ({ html: '<demo-link></demo-link>', sheets: [{ key: '' }] }),
			'rewrite_element_failed'
		]
	] as const)
		it(`a failed batch is retried one element at a time; one that ${what} goes out as ogygia rendered it (${code})`, async () => {
			const { chunk, failed } = chunked([picky(bad as (el: RewriteElement) => unknown)]);
			const out = await chunk(page);
			expect(out.html).toContain('<demo-link>bad</demo-link>');
			expect(out.html).toContain('Card title');
			expect(failed.map((f) => [f.code, f.name])).toEqual([[code, 'demo-link']]);
		});

	it('a render whose markup the browser may read differently from ogygia, around svg, goes out as ogygia rendered it, said with the construct and where it is', async () => {
		const { chunk, failed } = chunked([
			picky(() => '<demo-link><p><b>x</p><svg></b></svg></demo-link>')
		]);
		const out = await chunk(page);
		expect(out.html).toContain('<demo-link>bad</demo-link>');
		expect(failed.map((f) => [f.code, f.name])).toEqual([['rewrite_element_failed', 'demo-link']]);
		expect(failed[0].error).toBe(
			'the browser may read its html differently from ogygia, at "<demo-link><p><b>x</p><svg></b>": the browser closes a <b> it opened again, before </b>'
		);
	});

	it('a render whose end tag an open <p> keeps from closing is said with the element that blocks it', async () => {
		const { chunk, failed } = chunked([picky(() => '<demo-link><p>a<p>b</demo-link>')]);
		await chunk(page);
		expect(failed.map((f) => [f.code, f.name, f.error])).toEqual([
			[
				'rewrite_element_failed',
				'demo-link',
				'its html does not close everything it opens: an open <p> keeps </demo-link> from closing it'
			]
		]);
	});

	it('a render that writes og-h as an id ogygia never writes (00, 0x0) has lost the mark: said as rewrite_marks_lost, never settled as a host without a plan', async () => {
		for (const id of ['0$1', '$1x0', ' $1']) {
			const { chunk, failed } = chunked([
				picky((el) => el.html.replace(/og-h="(\d+)"/, `og-h="${id}"`))
			]);
			const out = await chunk(page);
			expect(out.html).toContain('<demo-link>bad</demo-link>');
			expect(failed.map((f) => [f.code, f.name])).toEqual([['rewrite_marks_lost', 'demo-link']]);
		}
	});

	it('a render that spoils a child mark of a restored element (og-c="0.01", <!--og-c 0.x t-->) has lost the mark: said as rewrite_marks_lost', async () => {
		const page = doc(island('<demo-link><b>x</b>t</demo-link>'));
		for (const spoil of [
			(h: string) => h.replace(/og-c="(\d+)\.(\d+)"/, 'og-c="$1.0$2"'),
			(h: string) => h.replace(/<!--og-c (\d+)\.(\d+)/, '<!--og-c $1.x'),
			(h: string) => h.replace(/og-c="(\d+)\.(\d+)"/, '')
		]) {
			const { chunk, failed } = chunked([
				{ match: 'demo-', render: (els) => els.map((el) => spoil(el.html)) }
			]);
			const out = await chunk(page);
			expect(out.html).toContain('<demo-link><b>x</b>t</demo-link>');
			expect(failed.map((f) => [f.code, f.name])).toEqual([['rewrite_marks_lost', 'demo-link']]);
		}
	});

	it('a batch with the wrong count is retried one at a time', async () => {
		const render = vi.fn((els: readonly RewriteElement[]) =>
			els.length > 1 ? [] : els.map((e) => fake_scoped(e.html))
		);
		const { chunk, failed } = chunked([{ match: 'demo-', render }]);
		const out = await chunk(page);
		expect(render).toHaveBeenCalledTimes(3);
		expect(out.html).toContain('sc-demo-link');
		expect(failed).toEqual([]);
	});

	it('a cancelled request: the batch is shipped as is, never retried, nothing said', async () => {
		const ac = new AbortController();
		const render = vi.fn(async (_els: readonly RewriteElement[]) => {
			ac.abort();
			throw new Error('cancelled');
		});
		const { chunk, failed } = chunked([{ match: 'demo-', render }], event_of(ac.signal));
		const out = await chunk(page);
		expect(out).toEqual({ html: page, head: '', body: '' });
		expect(render).toHaveBeenCalledTimes(1);
		expect(failed).toEqual([]);
	});

	it('a request cancelled while the elements are retried one at a time: shipped as is, nothing said, and no element’s render starts after the cancel (found by the long rewrite sim)', async () => {
		const ac = new AbortController();
		const render = vi.fn(async (els: readonly RewriteElement[]) => {
			if (els.length > 1) throw new Error('batch down');
			ac.abort();
			throw new Error('cancelled');
		});
		const { chunk, failed } = chunked([{ match: 'demo-', render }], event_of(ac.signal));
		const out = await chunk(page);
		expect(out).toEqual({ html: page, head: '', body: '' });
		expect(render.mock.calls.map((c) => c[0].length)).toEqual([2, 1]);
		expect(failed).toEqual([]);
	});

	it('a request cancelled during the first rewrite: the second never renders, and nothing is written', async () => {
		const ac = new AbortController();
		const first: ElementRewrite = {
			match: ['x-faq'],
			render(els) {
				ac.abort();
				return els.map((el) => el.html.replace('<x-faq', '<x-faq data-faq'));
			}
		};
		const second = vi.fn((els: readonly RewriteElement[]) => els.map((e) => fake_scoped(e.html)));
		const { chunk, failed } = chunked(
			[first, { match: 'demo-', render: second }],
			event_of(ac.signal)
		);
		const html = doc(island('<x-faq>q</x-faq><demo-card>a</demo-card>'));
		const out = await chunk(html);
		expect(out).toEqual({ html, head: '', body: '' });
		expect(second).not.toHaveBeenCalled();
		expect(failed).toEqual([]);
	});

	it('a later chunk of a cancelled request goes out as it came, never rendered', async () => {
		const ac = new AbortController();
		const render = vi.fn((els: readonly RewriteElement[]) => els.map((e) => fake_scoped(e.html)));
		const { chunk, failed } = chunked([{ match: 'demo-', render }], event_of(ac.signal));
		await chunk(doc('<demo-card>a</demo-card>').replace('</body></html>', ''), { done: false });
		ac.abort();
		const later = '<demo-card>b</demo-card></body></html>';
		expect(await chunk(later)).toEqual({ html: later, head: '', body: '' });
		expect(render).toHaveBeenCalledTimes(1);
		expect(failed).toEqual([]);
	});

	it('rule_rewrite_after_cancel: a render called after the request was cancelled is said with the rule’s code', async () => {
		const ac = new AbortController();
		ac.abort();
		const ctx = { signal: ac.signal } as RewriteContext;
		await call_render((els) => els.map((e) => e.html), [], ctx);
		expect(said.map((a) => String(a[0])).join('\n')).toContain('rule_rewrite_after_cancel');
	});

	it('rule_rewrite_outside_unplaced: something to write outside templates with no element it is for is said with the rule’s code, not dropped quietly', () => {
		new Outside({ outside: '' } as never, {
			spans: [],
			splits: [],
			safe: true,
			frees: [],
			refused: []
		}).add('<meta name="x">', -1);
		expect(said.map((a) => String(a[0])).join('\n')).toContain('rule_rewrite_outside_unplaced');
	});

	it('rule_rewrite_outside_unplaced: text put at a point inside a rewritten element, which is never written, is said with the rule’s code', () => {
		const html = '<p></p><x-a><template></template></x-a><p></p>';
		const start = html.indexOf('<x-a>');
		const end = html.indexOf('</x-a>') + 6;
		const span = {
			start,
			end,
			name: 'x-a',
			owned: false,
			context: Context.NONE,
			form: false,
			shadow: false,
			template: false,
			inert: false,
			owner: '',
			late: false,
			failed: null
		};
		const outside = new Outside({ outside: '<meta name="w">' } as never, {
			spans: [span],
			splits: [],
			safe: true,
			frees: [html.indexOf('</template>') + 11],
			refused: []
		});
		const out: string[] = [];
		outside.write(html, 0, start, out);
		outside.write(html, end, html.length, out);
		expect(out.join('')).not.toContain('<meta name="w">');
		expect(said.map((a) => String(a[0])).join('\n')).toContain('rule_rewrite_outside_unplaced');
	});

	it('production says each failure with its code, once per response and element name', async () => {
		const pass = rewrite_pass(
			[
				step_of(
					picky(() => {
						throw new Error('boom');
					})
				)
			],
			event_of(),
			{ dev: false }
		);
		const flags = { csr: false, answer: false, head: true, body: true, done: false };
		await pass.document(page, flags);
		await pass.document(page, { ...flags, head: false });
		const lines = said.map((a) => String(a[0]));
		expect(lines.filter((l) => l.includes('rewrite_element_failed'))).toHaveLength(1);
	});
});

describe('buggify points: each way a render fails, drawn by the simulator', () => {
	const platform = globalThis as { buggify?: (point: string) => boolean };
	const on = (...points: string[]) => {
		platform.buggify = (p) => points.includes(p);
	};
	afterEach(() => {
		delete platform.buggify;
	});
	const page = doc(island('<demo-card>one</demo-card><demo-link>two</demo-link>'));

	it('rewrite.render-count: a batch one result short is retried one at a time, and an element whose own answer is short goes out as ogygia rendered it', async () => {
		on('rewrite.render-count');
		const seen: RewriteElement[][] = [];
		const { chunk, failed } = chunked([scoped(seen)]);
		const out = await chunk(page);
		expect(seen.map((s) => s.length)).toEqual([2, 1, 1]);
		expect(out.html).toBe(page);
		expect(failed.map((f) => [f.code, f.name, f.error])).toEqual([
			['rewrite_element_failed', 'demo-card', 'render returned 0 result(s) for 1 element(s)'],
			['rewrite_element_failed', 'demo-link', 'render returned 0 result(s) for 1 element(s)']
		]);
	});

	it('rewrite.render-malformed: a result that does not close what it opens goes out as ogygia rendered it', async () => {
		on('rewrite.render-malformed');
		const { chunk, failed } = chunked([scoped()]);
		const out = await chunk(page);
		expect(out.html).toBe(page);
		expect(failed.map((f) => [f.code, f.error])).toEqual([
			[
				'rewrite_element_failed',
				'its html does not close everything it opens: it leaves <div> open'
			],
			[
				'rewrite_element_failed',
				'its html does not close everything it opens: it leaves <div> open'
			]
		]);
	});

	it('rewrite.render-strips-marks: a result without the og-h of a host ogygia restores goes out as ogygia rendered it, said as its og-h lost', async () => {
		on('rewrite.render-strips-marks');
		const { chunk, failed } = chunked([scoped()]);
		const out = await chunk(page);
		expect(out.html).toBe(page);
		const og_h = expect.stringMatching(/^og-h="\d+" was dropped or spoiled$/);
		expect(failed.map((f) => [f.code, f.name, f.error])).toEqual([
			['rewrite_marks_lost', 'demo-card', og_h],
			['rewrite_marks_lost', 'demo-link', og_h]
		]);
	});

	it('rewrite.chunk-split: a chunk read as two, cut inside an element, ships that element unrendered and says so', async () => {
		on('rewrite.chunk-split');
		const render = vi.fn((els: readonly RewriteElement[]) => els.map((e) => fake_scoped(e.html)));
		const { chunk, failed } = chunked([{ match: 'demo-', render }]);
		await chunk(doc('').replace('</body></html>', ''), { done: false });
		const body = '<demo-card>a long enough card to hold the middle</demo-card>';
		const out = await chunk(body, { head: false, body: false });
		expect(out.html).toBe(body);
		expect(render).not.toHaveBeenCalled();
		expect(failed.map((f) => [f.code, f.name])).toEqual([['rewrite_element_split', 'demo-card']]);
	});
});

describe('several rewrites', () => {
	it('run in order on one marking: the second sees the first one’s output, marks intact', async () => {
		const seen: RewriteElement[][] = [];
		const outer: ElementRewrite = {
			match: ['x-faq'],
			render: (els) =>
				els.map((el) =>
					el.html
						.replace('<x-faq', '<x-faq data-faq')
						.replace('</x-faq>', '<demo-card>made</demo-card></x-faq>')
				)
		};
		const { chunk } = chunked([outer, scoped(seen)]);
		const out = await chunk(doc(island('<x-faq><demo-card>q</demo-card></x-faq>')));
		expect(seen[0].map((e) => [e.html.startsWith('<demo-card og-h="0"'), e.restored])).toEqual([
			[true, true],
			[false, false]
		]);
		expect(out.html).toContain('data-faq');
		expect(out.body).toBe(RESTORER_SCRIPT);
	});
});

describe('sheet attributes', () => {
	const with_sheets = (sheets: unknown): ElementRewrite => ({
		match: 'demo-',
		render: (els) => els.map((el) => ({ html: fake_scoped(el.html), sheets }) as RewriteResult)
	});

	it('are written on the sheet’s tag after its key and owner, values escaped, on a page <style> and a shadow <template> alike', async () => {
		const { chunk, failed } = chunked([
			with_sheets([
				{ key: 'p', css: 'a{}', scope: 'page', attrs: { nonce: 'a"b&c', media: 'screen' } },
				{ key: 's', css: 'b{}', scope: 'shadow', attrs: { 'data-lib': 'x<y' } }
			])
		]);
		const out = await chunk(doc(island('<demo-card>a</demo-card>')));
		expect(failed).toEqual([]);
		expect(out.head).toContain(
			'<style data-og-head="p" data-og-owner="f1" nonce="a&quot;b&amp;c" media="screen">a{}</style>'
		);
		expect(out.head).toContain(
			'<template data-og-head="s" data-og-owner="f1" data-lib="x<y"><style>b{}</style>'
		);
	});

	it('the first sheet of a key wins, attributes and all', async () => {
		const { chunk } = chunked([
			with_sheets([
				{ key: 'p', css: 'a{}', scope: 'page', attrs: { media: 'print' } },
				{ key: 'p', css: 'z{}', scope: 'page', attrs: { media: 'screen' } }
			])
		]);
		const out = await chunk(doc(island('<demo-card>a</demo-card>')));
		expect(out.head).toBe('<style data-og-head="p" data-og-owner="f1" media="print">a{}</style>');
	});

	for (const [attrs, reason] of [
		[{ onload: 'x' }, 'cannot carry the attribute "onload"'],
		[{ ONERROR: 'x' }, 'cannot carry the attribute "ONERROR"'],
		[{ 'og-h': '0' }, 'cannot carry the attribute "og-h"'],
		[{ 'data-og-head': 'k2' }, 'cannot carry the attribute "data-og-head"'],
		[{ 'ogygia-x': '1' }, 'cannot carry the attribute "ogygia-x"'],
		[{ 'data-ogygia-region-css': '1' }, 'cannot carry the attribute "data-ogygia-region-css"'],
		[{ 'DATA-OGYGIA-X': '1' }, 'cannot carry the attribute "DATA-OGYGIA-X"'],
		[{ 'xmlns:x': 'urn:x' }, 'cannot carry the attribute "xmlns:x"'],
		[{ xmlns: 'urn:x' }, 'cannot carry the attribute "xmlns"'],
		[{ 'xmlns-x': 'urn:x' }, 'cannot carry the attribute "xmlns-x"'],
		[{ XMLNSX: 'urn:x' }, 'cannot carry the attribute "XMLNSX"'],
		[{ shadowrootmode: 'open' }, 'cannot carry the attribute "shadowrootmode"'],
		[{ is: 'x-style' }, 'cannot carry the attribute "is"'],
		[{ 'a b': '1' }, 'attribute name "a b" is not a plain attribute name'],
		[{ 'x"><script>': '1' }, 'is not a plain attribute name'],
		[{ media: 1 }, 'attribute "media" needs a string value'],
		[['media'], 'attrs is an object of attribute names to string values']
	] as const)
		it(`a sheet attribute that cannot be written fails its element with the reason: ${JSON.stringify(attrs)}`, async () => {
			const { chunk, failed } = chunked([
				with_sheets([{ key: 'p', css: 'a{}', scope: 'page', attrs }])
			]);
			const out = await chunk(doc(island('<demo-card>a</demo-card>')));
			expect(failed.map((f) => f.code)).toEqual(['rewrite_element_failed']);
			expect(failed[0].error).toContain(reason);
			expect(out.html).not.toContain('Card title');
			expect(out.head).toBe('');
		});

	it('.check() lists an element whose sheet attribute was refused', async () => {
		const r = await rewrite(
			with_sheets([{ key: 'p', css: 'a{}', scope: 'page', attrs: { onclick: 'x' } }])
		).check('<demo-card>a</demo-card>');
		expect(r.failed).toEqual([
			{ name: 'demo-card', error: expect.stringContaining('cannot carry the attribute "onclick"') }
		]);
	});
});

describe('sheet owners (#2582)', () => {
	const asks = (sheets: unknown): ElementRewrite => ({
		match: 'demo-',
		render: (els) => els.map((el) => ({ html: fake_scoped(el.html), sheets }) as RewriteResult)
	});
	const PAGE = { key: 'p', css: 'a{}', scope: 'page' as const };
	const region = (fp: string, inner: string) =>
		`<ogygia-region entry="./a.js" data-og-fp="${fp}">${inner}</ogygia-region>`;

	it('a sheet only regions ask for names their outermost islands, so a navigation that keeps them keeps it', async () => {
		const { chunk } = chunked([asks([PAGE, SHEET])]);
		const out = await chunk(
			doc(
				region('f1', region('f9', '<demo-card>a</demo-card>')) +
					region('f2', '<demo-card>b</demo-card>')
			)
		);
		expect(out.head).toContain('<style data-og-head="p" data-og-owner="f1 f2">a{}</style>');
		expect(out.head).toContain('<template data-og-head="demo-card.shadow" data-og-owner="f1 f2">');
	});

	it('a sheet the page asks for outside every region names no owner: the page owns it', async () => {
		const { chunk } = chunked([asks([PAGE])]);
		const out = await chunk(
			doc(`${region('f1', '<demo-card>a</demo-card>')}<demo-card>b</demo-card>`)
		);
		expect(out.head).toContain('<style data-og-head="p">a{}</style>');
		expect(out.head).not.toContain('data-og-owner');
	});

	it('a sheet sent in an earlier chunk names a later chunk’s region in the document tail (#2692)', async () => {
		const { chunk } = chunked([asks([PAGE])]);
		const first = await chunk(
			`<!doctype html><html><head><title>t</title></head><body>${region('f1', '<demo-card>a</demo-card>')}`,
			{ done: false }
		);
		expect(first.head).toContain('<style data-og-head="p" data-og-owner="f1">a{}</style>');
		const second = await chunk(
			`${region('f2', '<demo-card>b</demo-card>')}${region('f1', '<demo-card>c</demo-card>')}</body></html>`
		);
		expect(second.html).toContain(
			`<script type="application/json" data-og-owners="data-og-head">${JSON.stringify({ p: ['f2'] })}</script>`
		);
	});

	it('a streamed document whose sheets name every owner as they are sent writes no owner record', async () => {
		const { chunk } = chunked([asks([PAGE])]);
		await chunk(
			`<!doctype html><html><head><title>t</title></head><body>${region('f1', '<demo-card>a</demo-card>')}`,
			{ done: false }
		);
		const second = await chunk(`${region('f1', '<demo-card>b</demo-card>')}</body></html>`);
		expect(second.html).not.toContain('data-og-owners');
	});

	it('a sheet attribute cannot name an owner itself', async () => {
		const { chunk, failed } = chunked([asks([{ ...PAGE, attrs: { 'data-og-owner': 'f7' } }])]);
		await chunk(doc(region('f1', '<demo-card>a</demo-card>')));
		expect(failed.map((f) => f.code)).toEqual(['rewrite_element_failed']);
	});
});

describe('og-handoff', () => {
	const with_handoff = (planned: boolean): ElementRewrite => ({
		match: 'demo-',
		render: (els) =>
			els.map((el) =>
				planned
					? fake_scoped(el.html).replace(' og-shadow=', ' og-handoff="replace" og-shadow=')
					: el.html.replace(' og-h="0"', ' og-h="0" og-handoff="replace" title="mine"')
			)
	});

	it('on a planned host it goes to the restorer, and is never in the attribute reset', async () => {
		const { pass } = chunked([with_handoff(true)]);
		const out = await pass.region('<demo-card class="own">a</demo-card>');
		expect(out).toContain('og-handoff="replace"');
		const reset = /og-r="([^"]*)"/.exec(out.slice(0, out.indexOf('>')));
		expect(reset).not.toBeNull();
		expect(reset![1].replace(/&quot;/g, '"')).not.toContain('og-handoff');
	});

	it('on a host without a plan it is taken off with the other marks', async () => {
		const { pass } = chunked([with_handoff(false)]);
		const out = await pass.region('<demo-card>a</demo-card>');
		expect(out).toContain('title="mine"');
		expect(out).not.toContain('og-handoff');
		expect(out).not.toContain('og-h=');
	});
});

describe('region answers', () => {
	it('every host is restored; sheets go inline for the runtime to hoist', async () => {
		const { pass } = chunked([scoped()]);
		const out = await pass.region('<demo-card>a</demo-card>');
		expect(out.startsWith('<template data-og-head="demo-card.shadow">')).toBe(true);
		expect(out).toContain('og-h="0"');
		expect(out).not.toContain('<script');
	});
});

describe('the page form', () => {
	it('holds the document until its last chunk and rewrites it whole', async () => {
		const page = vi.fn((html: string) => html.replace('<title>t</title>', '<title>T</title>'));
		const { chunk } = chunked([{ page }]);
		const a = doc('<p>x</p>');
		expect(await chunk(a.slice(0, 20), { done: false })).toEqual({ html: '', head: '', body: '' });
		const out = await chunk(a.slice(20));
		expect(out.html).toBe(a.replace('<title>t</title>', '<title>T</title>'));
		expect(page).toHaveBeenCalledTimes(1);
	});

	it('a page function that throws: production sends the document as ogygia rendered it, said as rewrite_page_failed', async () => {
		const err = vi.spyOn(console, 'error').mockImplementation(() => {});
		const { chunk } = chunked([
			{
				page: () => {
					throw new Error('down');
				}
			}
		]);
		const a = doc('<p>x</p>');
		expect((await chunk(a)).html).toBe(a);
		expect(String(err.mock.calls[0][0])).toContain('rewrite_page_failed');
		vi.restoreAllMocks();
	});

	it('a page function that spoils a child mark of a restored element (og-c="0.01", <!--og-c 0.x t-->) has lost the mark: the document goes out as ogygia rendered it, said as rewrite_page_failed', async () => {
		const a = doc(island('<demo-link><b>x</b>t</demo-link>'));
		for (const spoil of [
			(h: string) => h.replace(/og-c="(\d+)\.(\d+)"/, 'og-c="$1.0$2"'),
			(h: string) => h.replace(/<!--og-c (\d+)\.(\d+)/, '<!--og-c $1.x'),
			(h: string) => h.replace(/og-c="(\d+)\.(\d+)"/, '')
		]) {
			const err = vi.spyOn(console, 'error').mockImplementation(() => {});
			const { chunk } = chunked([{ page: spoil }]);
			expect((await chunk(a)).html).toBe(a);
			expect(String(err.mock.calls[0]?.[0])).toContain('rewrite_page_failed');
			vi.restoreAllMocks();
		}
	});

	it('a request cancelled while the page function ran: the document goes out as ogygia rendered it', async () => {
		const ac = new AbortController();
		const { chunk } = chunked(
			[
				{
					page: (html: string) => {
						ac.abort();
						return html.replace('<p>x</p>', '<p>late</p>');
					}
				}
			],
			event_of(ac.signal)
		);
		const a = doc('<p>x</p>');
		expect((await chunk(a)).html).toBe(a);
	});

	it('dev throws it', async () => {
		const pass = rewrite_pass(
			[
				step_of({
					page: () => {
						throw new Error('down');
					}
				})
			],
			event_of(),
			{ dev: true }
		);
		await expect(
			pass.document(doc(''), { csr: false, answer: false, head: true, body: true, done: true })
		).rejects.toThrow(/rewrite_page_failed/);
	});

	it('.html(str) runs the page function on a plain string, outside any request', async () => {
		const rw = rewrite({ page: (html, ctx) => `${html}:${ctx.kind}:${ctx.csr}` });
		expect(await rw.html('a')).toBe('a:document:false');
	});
});

describe('.check()', () => {
	it('lists failures, counts restored hosts, and has no DOM in node', async () => {
		const rw = rewrite({
			match: 'demo-',
			render: (els) =>
				els.map((el) => (el.name === 'demo-link' ? '<demo-link>' : fake_scoped(el.html)))
		});
		const r = await rw.check('<demo-card>a</demo-card><demo-link>b</demo-link>');
		expect(r.failed).toEqual([
			{ name: 'demo-link', error: expect.stringContaining('rewrite_element_failed') }
		]);
		expect(r.restored).toBe(1);
		expect(r.dom).toBeNull();
		expect(r.mismatches).toEqual([]);
	});
});
