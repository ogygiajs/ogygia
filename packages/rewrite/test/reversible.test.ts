/**
 * REVERSIBLE TRANSFORMS, the server half (src/reversible.ts): ogygia marks the markup before an
 * app's transform, the transform renders its plan on the hosts ogygia will restore, and settle keeps
 * exactly what the browser's restorer needs — or strips everything, for a host without a plan.
 */
import { describe, expect, it, vi } from 'vitest';
import {
	close_failure,
	closes_all,
	LocalMarks,
	mark,
	remap,
	restored_ids,
	restored_marks,
	settle,
	tag_name,
	transformMarkup
} from '../src/reversible.ts';
import { matcher } from '../src/scan.ts';
import { fake_scoped } from './fixtures/fake-scoped-render.ts';

const island = (inner: string) =>
	`<ogygia-region entry="./a.js" data-og-fp="f1">${inner}</ogygia-region>`;
const doc = (body: string) =>
	`<!doctype html><html><head><title>t</title></head><body>${body}</body></html>`;
/** a csr=false document with one island */
const page = (inner: string) => doc(island(inner));

describe('mark', () => {
	it('plans the hosts in Svelte-owned markup and around it; tags every custom element’s children', () => {
		const html = doc(
			`<demo-card class="shell"><p>server</p></demo-card><demo-card id="lake-host"><ogygia-region wake="none">${island('<b>x</b>')}</ogygia-region></demo-card>${island(`<demo-card class="own"><!--[--> Sign in <i>ok</i><!--]--></demo-card>`)}`
		);
		const m = mark(html, 'document', false)!;
		// a server-owned host with nothing Svelte-owned below: no plan
		expect(m.html).toContain('<demo-card og-u="0" class="shell"><p og-c="0.0">server</p>');
		// a server-owned host around an island: planned (adopting it would reach into the island)
		expect(m.html).toContain('<demo-card og-h="1" id="lake-host">');
		// in the island: planned, each child tagged — elements by attribute, text and comments by comment
		expect(m.html).toContain(
			'<demo-card og-h="2" class="own"><!--og-c 2.0 c--><!--[--><!--og-c 2.1 t--> Sign in <i og-c="2.2">ok</i><!--og-c 2.3 c--><!--]-->'
		);
		expect(m.record.hosts.get(2)!.children.get(1)!.text).toBe(' Sign in ');
	});

	it('a server-owned host around a hole is planned: ogygia swaps the hole, its runtime must not adopt it', () => {
		const hole = (inner: string) =>
			`<ogygia-region endpoint="/_og/r" render="defer">${inner}</ogygia-region>`;
		const m = mark(
			doc(
				`<demo-nav class="menu"><ul>${hole('<demo-tab>a</demo-tab>')}</ul></demo-nav><ogygia-region wake="none"><demo-bar>${hole('<i>b</i>')}</demo-bar></ogygia-region><ogygia-region wake="none"><demo-card><p>lake only</p></demo-card></ogygia-region>`
			),
			'document',
			false
		)!;
		// a host with a hole below: planned (adopting it would move the hole the runtime swaps)
		expect(m.html).toContain('<demo-nav og-h="0" class="menu">');
		// the hole's fallback is not Svelte's: its own hosts get no plan
		expect(m.html).toContain('<demo-tab og-u="1"');
		// inside a lake too — the hole is still swapped
		expect(m.html).toContain('<demo-bar og-h="2"');
		// a host with only a lake's opaque markup below: no plan, as before
		expect(m.html).toContain('<demo-card og-u="3">');
	});

	it('a document the router fetched is an answer: every host planned, as in a region answer', () => {
		const html = doc(
			`<demo-card class="shell"><p>server</p></demo-card>${island(`<demo-card class="own"><i>ok</i></demo-card>`)}`
		);
		// loaded as a document, the server-owned host is left to its own runtime
		expect(mark(html, 'document', false)!.html).toContain('<demo-card og-u="0" class="shell">');
		// fetched by the router, it meets a live host its runtime already unpacked: planned, restorable
		const m = mark(html, 'document', false, true)!;
		expect(m.html).toContain('<demo-card og-h="0" class="shell"><p og-c="0.0">server</p>');
		expect(m.html).toContain('<demo-card og-h="1" class="own">');
		expect([...m.record.hosts.values()].every((h) => h.planned)).toBe(true);
	});

	it('a baked live region is opaque like a lake: on a Kit-hydrated document its hosts get no plan, its islands keep theirs', () => {
		const baked = (inner: string) => `<ogygia-region live data-og-baked>${inner}</ogygia-region>`;
		const m = mark(
			doc(
				baked(
					`<demo-card hidden><p>x</p></demo-card>${island(`<demo-card class="own"><i>ok</i></demo-card>`)}`
				)
			),
			'document',
			true
		)!;
		// nothing hydrates the baked region's own markup: restoring it to Svelte's render would undo the
		// transform (a server-added `hidden` lost before the element's runtime set it again)
		expect(m.html).toContain('<demo-card og-u="0" hidden>');
		// an island inside it is still Svelte's: planned
		expect(m.html).toContain('<demo-card og-h="1" class="own">');
		// the same for a lake, the shape it now shares
		expect(
			mark(
				doc(`<ogygia-region wake="none"><demo-card><p>x</p></demo-card></ogygia-region>`),
				'document',
				true
			)!.html
		).toContain('og-u="0"');
	});

	it('a host whose children the browser moves, copies or builds otherwise than its markup reads gets no plan, even in an answer (review 11 H2)', () => {
		const plan = (inner: string) => mark(inner, 'region', false)!.html.match(/og-[hu]="0"/)?.[0];
		for (const inner of [
			'<demo-card><b>A<div>B</b>C</div></demo-card>',
			'<demo-card><i>A<p>B</i>C</p></demo-card>',
			'<demo-card><a>A<div><a>B</a></div></demo-card>',
			'<demo-card><table> A </table></demo-card>',
			'<demo-card><table><span>A</span></table></demo-card>',
			'<demo-card><b>A</demo-card>B',
			'<demo-card><p>A</demo-card>',
			'<demo-card></p>A</demo-card>',
			'<demo-card><a></div>x</a></demo-card>',
			'<demo-card>A'
		])
			expect(plan(inner), inner).toBe('og-u="0"');
		for (const inner of [
			'<demo-card><b>A</b><p>B</p><div><span>C</div></demo-card>',
			'<demo-card><table> <tr><td>A</td></tr> </table></demo-card>',
			'<demo-card><x-y>A</x-y></demo-card>'
		])
			expect(plan(inner), inner).toBe('og-h="0"');
	});

	it('a hidden input in a table, and a table the browser fostered from that has closed, leave later hosts their plan (review 12 MEDIUM)', () => {
		const plan = (html: string) => mark(html, 'region', false)!.html.match(/og-[hu]="0"/)?.[0];
		expect(plan('<table><input type="hidden"></table><demo-card>a</demo-card>')).toBe('og-h="0"');
		expect(plan('<table>X</table><demo-card>a</demo-card>')).toBe('og-h="0"');
		expect(plan('<table><span>X</span></table><div><demo-card>a</demo-card></div>')).toBe(
			'og-h="0"'
		);
		expect(plan('<table>X<demo-card>a</demo-card></table>')).toBe('og-u="0"');
	});

	it('a Kit-hydrated document is Svelte-owned throughout its body; a region answer plans every host', () => {
		expect(mark(doc('<demo-card><p>x</p></demo-card>'), 'document', true)!.html).toContain(
			'og-h="0"'
		);
		expect(mark('<demo-card><p>x</p></demo-card>', 'region', false)!.html).toContain('og-h="0"');
		expect(mark('<p>no custom elements</p>', 'region', false)).toBeNull();
	});

	it('marks text a trimmer could change, deeper inside a planned host’s children — never the first text of a <pre>', () => {
		const m = mark(
			'<demo-card><p> a <b>b</b>c</p><pre>\n keep</pre></demo-card>',
			'region',
			false
		)!;
		expect(m.html).toContain('<p og-c="0.0"><!--og-t 0.0--> a <b>b</b>c</p>');
		expect(m.html).toContain('<pre og-c="0.1">\n keep</pre>');
	});
});

describe('settle', () => {
	it('a planned host keeps what the restorer needs: the attributes to reset, the text the render changed', async () => {
		const html = page(`<demo-card class="own"><!--[-->   Sign in <i>ok</i>  <!--]--></demo-card>`);
		const s = await transformMarkup(html, fake_scoped, { kind: 'document' });
		expect(s.planned).toBe(1);
		// the host: Svelte's class back, the renderer's data-title kept (og-keep), the plan kept
		expect(s.html).toContain('og-shadow="demo-card.shadow"');
		expect(s.html).toContain(`og-r="${'{&quot;class&quot;:&quot;own&quot;}'}"`);
		// a child element: the renderer's c-id goes at the restore
		expect(s.html).toContain(`og-r="{&quot;c-id&quot;:null}"`);
		// the text children: "   Sign in " was trimmed to " Sign in " (kept with its original); the
		// whitespace-only "  " was dropped (kept with its original, to be put back)
		expect(s.html).toContain('<!--og-c 0.1 t "   Sign in "-->');
		expect(s.html).toContain('<!--og-c 0.3 t "  "-->');
	});

	it('og-keep lists attributes split on any HTML whitespace: a tab keeps data-title as a space does', async () => {
		const html = page(`<demo-card class="own">x</demo-card>`);
		const tabbed = (h: string) =>
			fake_scoped(h).replace('og-keep="data-title"', 'og-keep="x\tdata-title"');
		const s = await transformMarkup(html, tabbed, { kind: 'document' });
		expect(s.html).toContain(`og-r="${'{&quot;class&quot;:&quot;own&quot;}'}"`);
		expect(s.html).not.toContain('data-title&quot;:null');
	});

	for (const [what, sep] of [
		['a newline', '\n'],
		['a tab', '\t'],
		['a carriage return', '\r'],
		['a form feed', '\f'],
		['a slash', '/']
	] as const)
		it(`a host whose render writes og-shadow after ${what}, not a space, is still restored`, async () => {
			const html = page(`<demo-card class="own">x</demo-card>`);
			const wrapped = (h: string) =>
				fake_scoped(h).replace(
					' og-shadow="demo-card.shadow"',
					`${sep}og-shadow="demo-card.shadow"`
				);
			const s = await transformMarkup(html, wrapped, { kind: 'document' });
			expect(s.planned).toBe(1);
			expect(s.html).toContain('og-r="');
			expect(restored_ids(s.html)).toEqual(new Set([0]));
		});

	it('a render that writes every attribute on a line of its own settles as one that writes them after spaces', async () => {
		const html = page(`<demo-card class="own"><p class="in"> x </p></demo-card>`);
		const spaced = await transformMarkup(html, fake_scoped, { kind: 'document' });
		const lined = await transformMarkup(
			html,
			(h) => fake_scoped(h).replace(/ (?=[a-z-]+=)/g, '\n'),
			{ kind: 'document' }
		);
		expect(lined.planned).toBe(spaced.planned);
		expect(lined.html.replace(/\n(?=[a-z-]+=)/g, ' ')).toBe(spaced.html);
	});

	it('taking a mark out of a tag never runs what stays together: a value keeps its space before a slash, a name before the next name', () => {
		const m = mark('<x-card class="own">x</x-card>', 'region', false)!;
		const rest = m.html.slice(m.html.indexOf('>') + 1);
		for (const [tag, kept] of [
			['<x-card og-h="0"class="a">', '<x-card class="a">'],
			['<x-card title=b og-h="0"/>', '<x-card title=b />'],
			['<x-card title=b\nog-h="0"//data-x="1">', '<x-card title=b //data-x="1">'],
			['<x-card class="a" og-h="0">', '<x-card class="a">'],
			['<x-card og-h="0" class="a">', '<x-card class="a">']
		] as const)
			expect(settle(`${tag}${rest}`, m.record).html).toBe(`${kept}x</x-card>`);
	});

	it('a < inside an attribute value before og-shadow does not hide the host’s plan', () => {
		const m = mark('<x-card class="own">x</x-card>', 'region', false)!;
		const rest = m.html.slice(m.html.indexOf('>') + 1);
		const s = settle(`<x-card og-h="0" title="a<b" og-shadow="k">${rest}`, m.record);
		expect(s.planned).toBe(1);
		expect(restored_ids(s.html)).toEqual(new Set([0]));
	});

	it('an og-h that is not a host id as ogygia writes one plans nothing, even with og-shadow', () => {
		const m = mark('<x-card class="own">x</x-card>', 'region', false)!;
		const rest = m.html.slice(m.html.indexOf('>') + 1);
		for (const id of ['00', '0x0', ' 0', '', 'NaN'])
			expect(settle(`<x-card og-h="${id}" og-shadow="k">${rest}`, m.record).planned).toBe(0);
	});

	it('a second og-h on one tag, which the browser drops, names no restored host', () => {
		expect(restored_ids('<x-card og-h="0" title=x og-h="1" og-shadow="k">')).toEqual(new Set([0]));
	});

	it('marks named in another case are read as the browser reads them: OG-SHADOW plans the host', async () => {
		const html = page(`<demo-card class="own">x</demo-card>`);
		const upper = (h: string) =>
			fake_scoped(h).replace(' og-shadow="demo-card.shadow"', ' OG-SHADOW="demo-card.shadow"');
		const s = await transformMarkup(html, upper, { kind: 'document' });
		expect(s.planned).toBe(1);
	});

	it('a host without a plan loses every mark: left exactly as the transform wrote it', async () => {
		const html = doc(
			'<demo-card class="shell"><p>server</p></demo-card><demo-skip><p> keep </p></demo-skip>'
		);
		const s = await transformMarkup(html, fake_scoped, { kind: 'document' });
		expect(s.planned).toBe(0);
		// (the fake stamps its c-id on the children it saw tagged; everything of ogygia's is gone)
		expect(s.html).toBe(fake_scoped(html).split('<p>server').join('<p c-id="0.1">server'));
		// an og-h host the transform skipped (no og-shadow): untouched, marks gone
		const r = await transformMarkup('<demo-skip class="x"><p> keep </p></demo-skip>', (h) => h, {
			kind: 'region'
		});
		expect(r.html).toBe('<demo-skip class="x"><p> keep </p></demo-skip>');
	});

	it('stand-ins: a start tag the parser would restructure, where the render made either side of it', async () => {
		// the page's own link wraps a host whose tree is a link: the tree's <a> would close the page's
		const html = page('<a href="/card"><demo-link>Go</demo-link></a>');
		const s = await transformMarkup(html, fake_scoped, { kind: 'document' });
		expect(s.stand_ins).toBe(1);
		expect(s.html).toContain(
			'<og-as class="link sc-demo-link" aria-hidden="true" tabindex="-1" href="#" tag="a">'
		);
		expect(s.html).toContain('</slot></og-as></demo-link></a>');
		// the page's own misnesting (neither side made by the render) is left alone
		const own = await transformMarkup(
			doc('<a href="/1"><span><a href="/2">x</a></span></a><demo-card><p>y</p></demo-card>'),
			fake_scoped,
			{ kind: 'document' }
		);
		expect(own.stand_ins).toBe(0);
	});

	it('a block the tree opens inside a Svelte <p> becomes a stand-in too', async () => {
		const html = page('<p>Buy <demo-card>now</demo-card></p>');
		const s = await transformMarkup(html, fake_scoped, { kind: 'document' });
		expect(s.html).toContain('<og-as class="card sc-demo-card" tag="div">');
	});

	it('head assets in a document’s body go to its head, once per key', async () => {
		const sheet = '<template data-og-head="demo-card.shadow">b{color:red}</template>';
		const withSheets = (h: string) => h.split('<demo-card').join(`${sheet}<demo-card`);
		const html = page('<demo-card><p>a</p></demo-card><demo-card><p>b</p></demo-card>');
		const s = await transformMarkup(html, (h) => withSheets(fake_scoped(h)), { kind: 'document' });
		expect(s.head).toEqual([sheet]);
		expect(s.html).not.toContain('data-og-head');
	});

	it('dev: each planned host’s original children, for the browser’s check', async () => {
		const html = page('<demo-card class="own"> Sign in </demo-card>');
		const s = await transformMarkup(html, fake_scoped, { kind: 'document', dev: true });
		expect(s.check).toEqual({ 0: ' Sign in ' });
	});

	it('a host ogygia will not restore gets no comment marks (its element children still carry their tag)', () => {
		const m = mark(doc('<demo-card><!--x--> text <p>y</p></demo-card>'), 'document', false)!;
		expect(m.html).toContain('<demo-card og-u="0"><!--x--> text <p og-c="0.2">y</p></demo-card>');
	});

	it('a planned host that is also a tagged child carries one attribute reset: its own', async () => {
		const html = page('<demo-card class="own"><demo-link class="inner">x</demo-link></demo-card>');
		const s = await transformMarkup(html, fake_scoped, { kind: 'document' });
		const at = s.html.indexOf('<demo-link');
		const inner = s.html.slice(at, s.html.indexOf('>', at));
		expect(inner).toContain('og-h="1"');
		expect(inner.split(' og-r=').length).toBe(2);
		// (the host's reset: the renderer's c-id gone, its class back, its og-keep attribute kept)
		expect(inner).toContain(`og-r="{&quot;c-id&quot;:null,&quot;class&quot;:&quot;inner&quot;}"`);
	});

	it('a tagged child that is a host ogygia won’t restore keeps the attributes its runtime adopts it by', async () => {
		// a server-owned host around an island (planned) with a plain server-owned host among its children
		const html = doc(
			`<demo-card class="shell"><demo-skip data-x="1">nav</demo-skip><ogygia-region wake="none">${island('<b>i</b>')}</ogygia-region></demo-card>`
		);
		const adopt = (h: string) => fake_scoped(h).split('<demo-skip').join('<demo-skip s-id="4"');
		const s = await transformMarkup(html, adopt, { kind: 'document' });
		const at = s.html.indexOf('<demo-skip');
		const skip = s.html.slice(at, s.html.indexOf('>', at));
		expect(skip).toContain('s-id="4"');
		expect(skip).not.toContain('og-r');
	});

	it('settle alone drops marks of hosts the transform never planned', () => {
		const m = mark('<demo-card><p> x </p></demo-card>', 'region', false)!;
		const s = settle(m.html, m.record);
		expect(s.html).toBe('<demo-card><p> x </p></demo-card>');
	});
});

describe('a page tag that closes a custom element around it', () => {
	it('is the page’s, not the render’s: settle never makes it a stand-in (found by the round-trip fuzz)', () => {
		const html = '<li><x-b class="q"><li title="t">a</li></x-b></li>';
		const m = mark(html, 'region', false)!;
		const s = settle(`${m.html}<!--r-->`, m.record);
		expect(s.stand_ins).toBe(0);
		expect(s.html).toBe(`${html}<!--r-->`);
	});

	it('a page tag the browser drops inside a host stays the page’s: no stand-in, byte for byte (found by the round-trip fuzz)', () => {
		for (const html of [
			'<li><x-b title="t"><td></td>a</li>',
			'<x-b><form><form></form></form></x-b>'
		]) {
			const m = mark(html, 'region', false)!;
			const s = settle(`${m.html}<!--r-->`, m.record);
			expect(s.stand_ins, html).toBe(0);
			expect(s.html, html).toBe(`${html}<!--r-->`);
		}
	});

	it('a tag the render adds that the browser drops is still a stand-in', () => {
		const m = mark('<x-b>a</x-b>', 'region', true)!;
		const s = settle(m.html.replace('>a<', '><td>a</td><'), m.record);
		expect(s.stand_ins).toBe(1);
		expect(s.html).toContain('<og-as tag="td">a</og-as>');
	});
});

describe('a page’s own og- comment that never closes', () => {
	it('is not read as a mark: no child, no host id moved, the render keeps the page’s bytes', async () => {
		expect(restored_marks('<div og-h="1">a<!--og-c 1.2345').children).toEqual(new Set());
		expect(remap('<x-a og-h="0"></x-a><!--og-c 0.12345', () => 7)).toBe(
			'<x-a og-h="7"></x-a><!--og-c 0.12345'
		);
		const html = '<div><x-a>hi<!--og-t 0.0 "zz"</x-a></div>';
		const out = await transformMarkup(html, (h) => h.replace('hi', 'HI'), { kind: 'region' });
		expect(out.html).toBe(html.replace('hi', 'HI'));
	});
});

describe('a page’s own closed comment that reads like a mark', () => {
	it('goes out as the page wrote it from a render that plans no host (#2423)', async () => {
		const html =
			'<div><x-a><p>hi</p><!--og-t 0.0 "zz"--><!--og-c 0.1 t--><!og-c 0.0 c><!--og-e - q--></x-a></div>';
		const out = await transformMarkup(html, (h) => h.replace('hi', 'HI'), { kind: 'region' });
		expect(out.html).toBe(html.replace('hi', 'HI'));
	});
});

describe('closes_all', () => {
	it('takes HTML that closes what it opens, implied closes and voids included', () => {
		for (const ok of [
			'<x-a><p>a<p>b</p></x-a>',
			'<x-a><img><br></x-a> text',
			'<svg><path/></svg><x-b></x-b>',
			'<x-a><script>if (a < b) {}</script></x-a>',
			'',
			'1 < 2'
		])
			expect(closes_all(ok), ok).toBe(true);
	});
	it('refuses HTML that would take in the page after it, or close an element around it', () => {
		for (const bad of [
			'<x-a></x-a><!-- open',
			'<x-a></x-a><!x',
			'<x-a><div>',
			'<x-a><p>a<p>b</x-a>',
			'<x-a><div class="gap"/></x-a>',
			'<x-a></x-a></div>',
			'<x-a><!-- open',
			'<x-a></x-a><script>',
			'<x-a></x-a><b',
			'<x-a title="x></x-a>'
		])
			expect(closes_all(bad), bad).toBe(false);
		expect(close_failure('<svg><![CDATA[x</svg>')).not.toBe(null);
	});
	it('refuses a render that ends in a lone <, which the page text after it would join into a tag (#2431)', () => {
		for (const bad of ['<x-a></x-a><', '<', 'a <x-a>b</x-a><'])
			expect(closes_all(bad), bad).toBe(false);
		expect(close_failure('<x-a></x-a><')?.why).toBe('it ends inside a tag or comment');
		for (const ok of ['1 < 2', '<x-a></x-a>< ', '<script>a <</script>'])
			expect(closes_all(ok), ok).toBe(true);
	});
	it('names what keeps an end tag from closing, or what is left open', () => {
		expect(close_failure('<x-a><p>a<p>b</x-a>')?.why).toBe(
			'an open <p> keeps </x-a> from closing it'
		);
		expect(close_failure('<x-a><div>')?.why).toBe('it leaves <div> open');
		expect(close_failure('<x-a></x-a></div>')?.why).toBe('</div> closes an element around it');
		expect(close_failure('<x-a><!-- open')?.why).toBe('it ends inside a tag or comment');
		expect(close_failure('<x-a></x-a>')).toBe(null);
	});
});

describe('restored_ids', () => {
	it('reads og-h however a serializer quotes it', () => {
		expect([...restored_ids(`<a og-h="1"><b og-h='2'><i og-h=3></i></b></a>`)]).toEqual([1, 2, 3]);
	});

	it('a host-looking tag in a style the browser reads as text, after an svg a formatting element, an ignored tag or an li closed, is never restored', () => {
		for (const forged of [
			'<p><b>x</p><svg></b><style><x-z og-h="0" og-shadow="k"></style>',
			'<a href=1>x<div><svg></a><style><x-z og-h="0" og-shadow="k"></style>',
			'<div><td><svg></div><style><x-z og-h="0" og-shadow="k"></style>',
			'<x-a><body><svg></x-a><style><x-z og-h="0" og-shadow="k"></style>',
			'<li><section><li><svg></section><style><x-z og-h="0" og-shadow="k"></style>',
			'<dd><article><dt><svg></article><style><x-z og-h="0" og-shadow="k"></style>'
		])
			expect(restored_ids(forged), forged).toEqual(new Set());
	});

	it('a start tag the parser ignores carries no host, so no mark is restored for it (review 5 M1)', () => {
		for (const ignored of [
			'<form><form og-h="0" og-shadow="k">',
			'<div><td og-h="0" og-shadow="k">',
			'<x-a><head og-h="0">'
		])
			expect(restored_ids(ignored), ignored).toEqual(new Set());
		expect(restored_ids('<form></form><form og-h="0" og-shadow="k">')).toEqual(new Set([0]));
	});

	it('a <frame>, a form the pointer refuses and a select in a select carry no host (review 6 M1)', () => {
		expect(
			restored_ids('<x-card og-h="0" og-shadow="k">a<frame og-h="1" og-shadow="k">b</x-card>')
		).toEqual(new Set([0]));
		expect(restored_ids('<div><form></div><form og-h="1" og-shadow="k">x</form>')).toEqual(
			new Set()
		);
		expect(
			restored_ids(
				'<x-card og-h="0" og-shadow="k"><select><select og-h="1" og-shadow="k"></select></x-card>'
			)
		).toEqual(new Set([0]));
	});

	it('a CDATA at an integration point with a < before its end, which engines read apart, gives no host', () => {
		for (const contested of [
			'<svg><foreignObject><![CDATA[ a > <x-z og-h="0" og-shadow="k"> ]]>',
			'<math><mi><![CDATA[ > <x-z og-h="0" og-shadow="k"> ]]></mi></math>',
			'<svg><foreignObject><![CDATA[ > <div> ]]></foreignObject><style><x-z og-h="0" og-shadow="k"></style></svg>'
		])
			expect(restored_ids(contested), contested).toEqual(new Set());
		// (one with no < before its end reads the same everywhere)
		expect(
			restored_ids('<svg><foreignObject><![CDATA[ a ]]><x-z og-h="0" og-shadow="k"></x-z>')
		).toEqual(new Set([0]));
	});

	it('inside svg, CDATA is text: a host-looking tag in it is never restored, and mark writes nothing into it', () => {
		const cdata = '<svg><![CDATA[ a > <x-z og-h="1" og-shadow="k"> ]]></svg>';
		expect(restored_ids(`<x-a og-h="0" og-shadow="k">${cdata}</x-a>`)).toEqual(new Set([0]));
		const m = mark(`<x-a>t${cdata}</x-a>`, 'region', false)!;
		expect(m.html).toContain(cdata.slice(5, -6));
		const s = settle(
			`<x-a og-h="0" og-shadow="k">${m.html.slice(m.html.indexOf('>') + 1)}`,
			m.record
		);
		expect(s.planned).toBe(1);
		expect(restored_ids(s.html)).toEqual(new Set([0]));
	});

	it('inside svg, style holds markup as the browser reads it: an og-h there is read, not skipped as raw text', () => {
		expect(restored_ids('<svg><style><x-z og-h="5" og-shadow="k"></style></svg>')).toEqual(
			new Set([5])
		);
	});

	it('reads an id only as settle plans one: an og-h of 00, 0x0, 1e1 or " 0" names no restored host', () => {
		for (const id of ['00', '0x0', '1e1', ' 0', '01', ''])
			expect(restored_ids(`<x-card og-h="${id}" og-shadow="k">`)).toEqual(new Set());
	});
});

describe('settle on a long text that spells og-shadow', () => {
	const settled_from = (html: string) => {
		const marked = mark(html, 'region', false)!;
		return settle(marked.html.replace('og-h="0"', 'og-h="0" og-shadow="k"'), marked.record);
	};
	const walked = (html: string): number => {
		const marked = mark(html, 'region', false)!;
		const out = marked.html.replace('og-h="0"', 'og-h="0" og-shadow="k"');
		html = out;
		let n = 0;
		const last = (
			Object.getOwnPropertyDescriptor(String.prototype, 'lastIndexOf') as {
				value: (this: string, s: string, from?: number) => number;
			}
		).value;
		const first = (
			Object.getOwnPropertyDescriptor(String.prototype, 'indexOf') as {
				value: (this: string, s: string, from?: number) => number;
			}
		).value;
		const back = vi.spyOn(String.prototype, 'lastIndexOf').mockImplementation(function (
			this: string,
			s: string,
			from?: number
		) {
			const r = last.call(this, s, from);
			if (this === html) n += (from ?? this.length) - (r === -1 ? 0 : r);
			return r;
		});
		const ahead = vi.spyOn(String.prototype, 'indexOf').mockImplementation(function (
			this: string,
			s: string,
			from?: number
		) {
			const r = first.call(this, s, from);
			if (this === html) n += (r === -1 ? this.length : r) - (from ?? 0);
			return r;
		});
		try {
			settle(out, marked.record);
		} finally {
			back.mockRestore();
			ahead.mockRestore();
		}
		return n;
	};

	it('text that spells og-shadow before any tag does not end the plan: the host after it is planned', () => {
		expect(settled_from('og-shadow <x-card>a</x-card>').planned).toBe(1);
	});

	it('reads each character a bounded number of times, in any case and after a stray <: never once per word', () => {
		const words = 'og-shadow '.repeat(4000);
		for (const html of [
			`<x-card>${words}</x-card>`,
			`<x-card>${words.toUpperCase()}</x-card>`,
			`<x-card>a < b ${words}</x-card>`,
			`<x-card>${'< og-shadow '.repeat(4000)}</x-card>`
		])
			expect(walked(html)).toBeLessThanOrEqual(4 * html.length);
	});
});

describe('a render whose end tag closes the HTML element an svg sits in', () => {
	it('restored_ids reads no mark inside the style or script after it, as the browser reads none', () => {
		expect(
			restored_ids('<x-a og-h="1"><svg></x-a><style><x-z og-h="0" og-shadow="k"></style>')
		).toEqual(new Set([1]));
		expect(restored_ids(`<div><svg></div><script>var s="<x-z og-h='7'>"</script>`)).toEqual(
			new Set()
		);
	});

	it('settle leaves the style after it byte for byte', () => {
		const marked = mark('<x-card><i>a</i></x-card>', 'region', false)!;
		const style = '<style><x-z og-u="5" og-c="0.0"></style>';
		const out = settle(
			`<x-card og-h="0" og-shadow="k"><div><svg></div>${style}</x-card>`,
			marked.record
		);
		expect(out.html).toContain(style);
	});
});

describe('localize_marks', () => {
	it('gives back the same string when the marks already count from 0', () => {
		const block = '<demo-card og-h="0"><!--og-c 0.0 t--> a </demo-card>';
		const local = new LocalMarks(block);
		expect(local.html).toBe(block);
		expect(local.back('x')).toBe('x');
	});
	it('reads a comment mark’s id by the one id rule: 05.0 or 5.x is no id, and stays as written', () => {
		const local = new LocalMarks('<demo-card og-h="5"><!--og-c 5.0 t-->a</demo-card>');
		expect(local.html).toBe('<demo-card og-h="0"><!--og-c 0.0 t-->a</demo-card>');
		expect(local.back('<demo-card og-h="0"><!--og-c 00.0 t--><!--og-c 0.x t-->a</demo-card>')).toBe(
			'<demo-card og-h="5"><!--og-c 00.0 t--><!--og-c 0.x t-->a</demo-card>'
		);
	});

	it('reads back ids a serializer requoted', () => {
		const local = new LocalMarks('<demo-card og-h="7"></demo-card>');
		expect(local.html).toBe('<demo-card og-h="0"></demo-card>');
		expect(local.back(`<demo-card og-h='0'></demo-card>`)).toBe(`<demo-card og-h='7'></demo-card>`);
		expect(local.back('<demo-card og-h=0></demo-card>')).toBe('<demo-card og-h=7></demo-card>');
	});
	it('renumbers a block’s marks from 0 for a cache key, and puts the document’s ids back after', () => {
		const block =
			'<demo-card og-h="41" class="x"><!--og-c 41.0 t--> a <demo-card og-h="42" og-c="41.1">b</demo-card><!--og-t 41.3--> </demo-card>';
		const local = new LocalMarks(block);
		expect(local.html).toBe(
			'<demo-card og-h="0" class="x"><!--og-c 0.0 t--> a <demo-card og-h="1" og-c="0.1">b</demo-card><!--og-t 0.3--> </demo-card>'
		);
		const rendered = local.html.replace('class="x"', 'class="x sc-h" og-shadow="k"');
		expect(local.back(rendered)).toBe(block.replace('class="x"', 'class="x sc-h" og-shadow="k"'));
	});
});

describe('tag_name', () => {
	it('lowers ASCII letters only, as HTML does: <X-É> reads as x-É', () => {
		expect(tag_name('<X-É>', 1, 4)).toBe('x-É');
		expect(tag_name('<x-É>', 1, 4)).toBe('x-É');
		expect(tag_name('<DIV>', 1, 4)).toBe('div');
	});

	it('a match names its tags as tag_name reads them: x-É matches <X-É>, not <x-é>', () => {
		for (const spec of ['X-É', ['X-É']]) {
			const m = matcher(spec);
			expect(m.test(tag_name('<X-É>', 1, 4))).toBe(true);
			expect(m.test(tag_name('<x-é>', 1, 4))).toBe(false);
		}
	});
});

it('a second <body> or <html> inside a host gets no dropped-tag mark, since the browser copies its attributes onto the first (review 10 L4)', () => {
	for (const extra of ['<body class="x">', '<html lang="en">']) {
		const m = mark(`<demo-card><b>a</b>${extra}A</demo-card>`, 'region', false, true)!;
		expect(m.html, extra).not.toMatch(/<(body|html)[^>]*og-/);
	}
	const frame = mark('<demo-card><b>a</b><frame>A</demo-card>', 'region', false, true)!;
	expect(frame.html).toContain('<frame og-c="0.-">');
});
