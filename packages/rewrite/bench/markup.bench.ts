// The rewrite's server passes over a streamed page (bench/page.ts: about 1 MB in 40 chunks, 300
// matched elements, half restored): the chunk scan for matches, each element's marks, the batch
// splice and settle of a whole response through an identity render, a page with no match (it
// should cost one read and nothing more), and the old whole-document mark and settle for the page
// form. Each scales with the page: steps should grow linearly with it.
import type { RequestEvent } from '@sveltejs/kit';
import { bench } from '@bench/heisenbench/bench';
import { close_failure, mark, mark_with, settle } from '../src/reversible.ts';
import { matcher, scan, scan_state } from '../src/scan.ts';
import { hold_out, holds } from '../src/hold.ts';
import { rewrite_pass, step_of } from '../src/pass.ts';
import type { ElementRewrite, RewriteElement } from '../src/types.ts';
import { fake_scoped } from '../test/fixtures/fake-scoped-render.ts';
import { streamed, svg_heavy, unmatched } from './page.ts';

const EVENT = { request: new Request('http://x/'), url: new URL('http://x/') } as RequestEvent;
const X = matcher('x-');
const identity = (els: readonly RewriteElement[]) => els.map((el) => el.html);
const scoped = (els: readonly RewriteElement[]) =>
	els.map((el) =>
		fake_scoped(el.html.replaceAll('x-card', 'demo-card')).replaceAll('demo-card', 'x-card')
	);

async function respond(
	chunks: readonly string[],
	render: ElementRewrite['render'],
	hold?: ElementRewrite['hold'],
	holdContent?: ElementRewrite['holdContent']
): Promise<number> {
	const pass = rewrite_pass([step_of({ match: 'x-', hold, holdContent, render })], EVENT, {
		dev: false
	});
	let bytes = 0;
	for (let i = 0; i < chunks.length; i++) {
		const out = await pass.document(chunks[i], {
			csr: false,
			answer: false,
			head: i === 0,
			body: i === chunks.length - 1,
			done: i === chunks.length - 1
		});
		bytes += out.html.length + out.head.length + out.body.length;
	}
	return bytes;
}

function elements(chunks: readonly string[]): string[] {
	const state = scan_state(false);
	const out: string[] = [];
	for (const c of chunks)
		for (const s of scan(c, X, state, false).spans) out.push(c.slice(s.start, s.end));
	return out;
}

bench(
	'rewrite scan: the outermost matches of every chunk of a streamed page',
	({ chunks }) => {
		const state = scan_state(false);
		let n = 0;
		for (const c of chunks) n += scan(c, X, state, false).spans.length;
		return n;
	},
	{ setup: () => ({ chunks: streamed() }), scale: (_ctx, k) => ({ chunks: streamed(k) }) }
);

/** A card with a declarative shadow root around its match, and a render whose end tag an open `<p>`
 *  blocks: what the scan and the render check read per element. */
const SHADOW_CARD =
	'<section><template shadowrootmode="open"><x-card><p>a</p></x-card></template><x-card>b</x-card></section>';
const BLOCKED = '<x-card><p>a<p>b</x-card>';

bench(
	'rewrite scan and render check: cards with declarative shadow roots, and renders an open <p> keeps from closing',
	({ html, renders }) => {
		let n = scan(html, X, scan_state(true), false).spans.length;
		for (const r of renders) n += close_failure(r)?.why.length ?? 0;
		return n;
	},
	{
		setup: () => ({
			html: SHADOW_CARD.repeat(20),
			renders: Array.from({ length: 20 }, () => BLOCKED)
		}),
		scale: (_ctx, k) => ({
			html: SHADOW_CARD.repeat(20 * k),
			renders: Array.from({ length: 20 * k }, () => BLOCKED)
		})
	}
);

/** Renders with a link inside a link: one a host's render made, which settle stands in, and one
 *  the page wrote itself, which closes the outer link early. */
const LINKED = [
	'<x-card og-h="0"><a href="/p">p<div><a class="t">t</a></div></a></x-card>',
	'<x-card><a href="/p">p<a href="/q">q</a></a></x-card>'
];

bench(
	'rewrite render check: renders with a link inside a link, read as settle stands them in',
	({ renders }) => {
		let n = 0;
		for (const r of renders) n += close_failure(r)?.why.length ?? 0;
		return n;
	},
	{
		setup: () => ({ renders: Array.from({ length: 20 }, (_, i) => LINKED[i % 2]) }),
		scale: (_ctx, k) => ({ renders: Array.from({ length: 20 * k }, (_, i) => LINKED[i % 2]) })
	}
);

bench(
	'rewrite: a whole streamed response that draws its icons as inline svg, through an identity render',
	async ({ chunks }) => respond(chunks, identity),
	{ setup: () => ({ chunks: svg_heavy() }), scale: (_ctx, k) => ({ chunks: svg_heavy(k) }) }
);

bench(
	'rewrite: a page with no match goes out as it came',
	async ({ chunks }) => respond(chunks, identity),
	{ setup: () => ({ chunks: [unmatched()] }), scale: (_ctx, k) => ({ chunks: [unmatched(k)] }) }
);

bench(
	'rewrite mark: each matched element marked on its own',
	({ els }) => {
		let n = 0;
		for (let i = 0; i < els.length; i++)
			n +=
				mark_with(els[i], { doc: false, csr: false, all: false, owned: i % 2 === 0 })?.html
					.length ?? 0;
		return n;
	},
	{
		setup: () => ({ els: elements(streamed()) }),
		scale: (_ctx, k) => ({ els: elements(streamed(k)) })
	}
);

bench(
	'rewrite settle: each element after a scoped render',
	({ rendered }) => {
		let n = 0;
		for (const r of rendered) n += settle(r.html, r.record).html.length;
		return n;
	},
	{
		setup: () => ({ rendered: settled_inputs(1) }),
		scale: (_ctx, k) => ({ rendered: settled_inputs(k) })
	}
);

bench(
	'rewrite: a whole streamed response through an identity render (scan, mark, batch, splice, settle)',
	async ({ chunks }) => respond(chunks, identity),
	{ setup: () => ({ chunks: streamed() }), scale: (_ctx, k) => ({ chunks: streamed(k) }) }
);

bench(
	'rewrite: the same response at twice the size (linear: about twice the steps)',
	async ({ chunks }) => respond(chunks, identity),
	{ setup: () => ({ chunks: streamed(2) }) }
);

bench(
	'rewrite: a whole streamed response through a scoped render',
	async ({ chunks }) => respond(chunks, scoped),
	{ setup: () => ({ chunks: streamed() }), scale: (_ctx, k) => ({ chunks: streamed(k) }) }
);

bench(
	'rewrite usedBy: a scoped render whose badge sheet names its class; each restored card’s og-shadow gets its key',
	async ({ chunks }) =>
		respond(chunks, (els) =>
			scoped_sheets(els).map((r) => ({
				html: r.html.replace('Card title</b>', 'Card title</b><span class="sc-x-badge">1</span>'),
				sheets: [
					...r.sheets,
					{
						key: 'x-badge',
						css: 'span{color:blue}',
						scope: 'shadow' as const,
						usedBy: '.sc-x-badge'
					}
				]
			}))
		),
	{ setup: () => ({ chunks: streamed() }), scale: (_ctx, k) => ({ chunks: streamed(k) }) }
);

bench(
	'rewrite hold: a scoped render of cards that hold their icons, each put back where its mark went',
	async ({ chunks }) => respond(chunks, scoped, ['x-icon']),
	{ setup: () => ({ chunks: streamed() }), scale: (_ctx, k) => ({ chunks: streamed(k) }) }
);

bench(
	'rewrite holdContent: a scoped render of cards whose titles hold their text, put back into each title',
	async ({ chunks }) =>
		respond(chunks, scoped, undefined, (name, el) => name === 'h3' && !el.restored),
	{ setup: () => ({ chunks: streamed() }), scale: (_ctx, k) => ({ chunks: streamed(k) }) }
);

bench(
	'rewrite: matches only in the last chunk (the chunks before it are read once, at that match)',
	async ({ chunks }) => respond(chunks, identity),
	{ setup: () => ({ chunks: last_only() }) }
);

bench(
	'rewrite: two rewrites in sequence, the second rendering inside the first one’s elements',
	async ({ chunks }) => {
		const pass = rewrite_pass(
			[
				step_of({ match: ['x-card'], render: identity }),
				step_of({
					match: ['x-icon'],
					render: (els) => els.map((el) => el.html.replace('></x-icon>', '><b>*</b></x-icon>'))
				})
			],
			EVENT,
			{ dev: false }
		);
		let n = 0;
		for (let i = 0; i < chunks.length; i++)
			n += (
				await pass.document(chunks[i], {
					csr: false,
					answer: false,
					head: i === 0,
					body: false,
					done: false
				})
			).html.length;
		return n;
	},
	{ setup: () => ({ chunks: streamed() }) }
);

bench(
	'rewrite: a batch that throws, retried one element at a time (one in ten still fails)',
	async ({ chunks }) => {
		const failed: unknown[] = [];
		const pass = rewrite_pass(
			[
				step_of({
					match: 'x-',
					render(els) {
						if (els.length > 1) throw new Error('the batch failed');
						if (els[0].html.includes('Card 1')) return [{ html: '<x-card>', sheets: [] }];
						return scoped_sheets(els);
					}
				})
			],
			EVENT,
			{ dev: false, failed: (f) => failed.push(f) }
		);
		for (let i = 0; i < chunks.length; i++)
			await pass.document(chunks[i], {
				csr: false,
				answer: false,
				head: i === 0,
				body: false,
				done: false
			});
		return failed.length;
	},
	{ setup: () => ({ chunks: streamed() }) }
);

bench(
	'rewrite: a region answer of 30 elements, rewritten whole',
	async ({ answer }) =>
		(
			await rewrite_pass([step_of({ match: 'x-', render: scoped_sheets })], EVENT, {
				dev: false
			}).region(answer)
		).length,
	{ setup: () => ({ answer: streamed(1)[1] }) }
);

bench(
	'rewrite page form: a document through rewrite({ page }), held to its last chunk',
	async ({ chunks }) => {
		const pass = rewrite_pass([step_of({ page: (html: string) => html })], EVENT, { dev: false });
		let n = 0;
		for (let i = 0; i < chunks.length; i++)
			n += (
				await pass.document(chunks[i], {
					csr: false,
					answer: false,
					head: i === 0,
					body: i === chunks.length - 1,
					done: i === chunks.length - 1
				})
			).html.length;
		return n;
	},
	{ setup: () => ({ chunks: streamed() }) }
);

bench(
	'rewrite page form: the whole document marked, then settled',
	({ html }) => {
		const m = mark(html, 'document', false)!;
		return settle(m.html, m.record).html.length;
	},
	{
		setup: () => ({ html: streamed().join('') }),
		scale: (_ctx, k) => ({ html: streamed(k).join('') })
	}
);

const SECTION =
	'<section class="s"><h2 class="t">Heading</h2><p>Text with <a href="/a">a link</a> and <x-tag>a tag</x-tag>.</p></section>';

const ordinary = (k: number, islands: boolean) => {
	const body = islands
		? Array.from(
				{ length: 400 * k },
				(_, i) =>
					`<ogygia-region entry="./c.js" data-og-fp="f${i}">${SECTION.repeat(5)}</ogygia-region>`
			).join('')
		: `${'<div class="d">a plain line of text</div>'.repeat(2000 * k)}<x-tag>a</x-tag>`;
	const m = mark(
		`<!doctype html><html><head><title>t</title></head><body>${body}</body></html>`,
		'document',
		false
	)!;
	return { html: m.html, record: m.record };
};

bench(
	'rewrite settle: an ordinary page whose islands hold sections, no host planned (every mark taken out)',
	({ html, record }) => settle(html, record).html.length,
	{ setup: () => ordinary(1, true), scale: (_ctx, k) => ordinary(k, true) }
);

bench(
	'rewrite settle: an ordinary page of plain divs, nothing marked',
	({ html, record }) => settle(html, record).html.length,
	{ setup: () => ordinary(1, false), scale: (_ctx, k) => ordinary(k, false) }
);

const spelled = (k: number) => {
	const m = mark(
		`<x-card>a < b ${'og-shadow OG-SHADOW '.repeat(800 * k)}</x-card>`,
		'region',
		false
	)!;
	return { html: m.html, record: m.record };
};

bench(
	'rewrite settle: an element whose text spells og-shadow over and over (steps grow with the text, never with its square)',
	({ html, record }) => settle(html, record).html.length,
	{ setup: () => spelled(1), scale: (_ctx, k) => spelled(k) }
);

const UNMATCHED = 40;
const svg_left_open = (n: number) =>
	`<x-card><svg>${'<g>'.repeat(n)}${'</x>'.repeat(n)}</svg></x-card>`;
const spans_left_open = (n: number) => `<x-card>${'<span>'.repeat(n)}${'</q>'.repeat(n)}</x-card>`;

bench(
	'rewrite scan, adversarial: an svg of nested groups, then as many end tags that close nothing (linear)',
	({ html }) => scan(html, X, scan_state(true), false, true).spans.length,
	{
		setup: () => ({ html: svg_left_open(UNMATCHED) }),
		scale: (_ctx, k) => ({ html: svg_left_open(UNMATCHED * k) })
	}
);

bench(
	'rewrite hold, adversarial: nested spans, then as many end tags that close nothing (linear)',
	({ html }) => (hold_out(html, holds('x-panel'), null) === null ? 0 : 1),
	{
		setup: () => ({ html: spans_left_open(UNMATCHED) }),
		scale: (_ctx, k) => ({ html: spans_left_open(UNMATCHED * k) })
	}
);

const paragraphs_left_open = (n: number) =>
	`<div class="body">${'<p>some words of text here '.repeat(n)}</div>`;

bench(
	'rewrite render check, adversarial: a render of paragraphs left open, each closed by the next (linear)',
	({ html }) => close_failure(html)?.why.length ?? 0,
	{
		setup: () => ({ html: paragraphs_left_open(UNMATCHED) }),
		scale: (_ctx, k) => ({ html: paragraphs_left_open(UNMATCHED * k) })
	}
);

const comment_left_open = (n: number) => [
	'<x-card><p><!--',
	...Array.from({ length: n }, () => 'a comment chunk -'),
	'--></p></x-card>'
];

bench(
	'rewrite scan, adversarial: a comment left open across as many chunks (linear)',
	({ chunks }) => {
		const state = scan_state(true);
		let n = 0;
		for (const chunk of chunks) n += scan(chunk, X, state, false).spans.length;
		return n;
	},
	{
		setup: () => ({ chunks: comment_left_open(UNMATCHED) }),
		scale: (_ctx, k) => ({ chunks: comment_left_open(UNMATCHED * k) })
	}
);

const staircase = (n: number) => '<div><x-a></x-a>'.repeat(n);

bench(
	'rewrite scan, adversarial: a staircase of nested elements, each holding a matched element (linear)',
	({ html }) => scan(html, X, scan_state(true), false, true).spans.length,
	{
		setup: () => ({ html: staircase(UNMATCHED) }),
		scale: (_ctx, k) => ({ html: staircase(UNMATCHED * k) })
	}
);

const SCRIPT_RUNS = ['a <!-- b', ' <script> c', ' </script> d', ' --> e ', '<!-->', ' f -'];

const script_left_open = (n: number) => [
	'<x-card><p><script>',
	...Array.from({ length: n }, (_, i) => SCRIPT_RUNS[i % SCRIPT_RUNS.length]),
	'</script></p></x-card>'
];

bench(
	'rewrite scan, adversarial: a script left open across as many chunks, through escaped and double-escaped runs (linear)',
	({ chunks }) => {
		const state = scan_state(true);
		let n = 0;
		for (const chunk of chunks) n += scan(chunk, X, state, false).spans.length;
		return n;
	},
	{
		setup: () => ({ chunks: script_left_open(UNMATCHED) }),
		scale: (_ctx, k) => ({ chunks: script_left_open(UNMATCHED * k) })
	}
);

const style_left_open = (n: number) => [
	'<x-card><style>',
	...Array.from({ length: n }, () => 'a{color:red} </styl'),
	'</style></x-card>'
];

bench(
	'rewrite scan, adversarial: a style left open across as many chunks (linear)',
	({ chunks }) => {
		const state = scan_state(true);
		let n = 0;
		for (const chunk of chunks) n += scan(chunk, X, state, false).spans.length;
		return n;
	},
	{
		setup: () => ({ chunks: style_left_open(UNMATCHED) }),
		scale: (_ctx, k) => ({ chunks: style_left_open(UNMATCHED * k) })
	}
);

function scoped_sheets(els: readonly RewriteElement[]) {
	return scoped(els).map((html) => ({
		html,
		sheets: [{ key: 'x-card.shadow', css: 'b{color:red}', scope: 'shadow' as const }]
	}));
}

const MOVED_CARD = '<x-card><table>t<tr><td>c</td></tr></table><x-y>y</x-y></x-card>';

bench(
	'rewrite mark: a card with text in its table, which the browser moves before the table',
	({ els }) => {
		let n = 0;
		for (let i = 0; i < els.length; i++)
			n += mark_with(els[i], { doc: false, csr: false, all: false, owned: true })?.html.length ?? 0;
		return n;
	},
	{
		setup: () => ({ els: Array.from({ length: 30 }, () => MOVED_CARD) }),
		scale: (_ctx, k) => ({ els: Array.from({ length: 30 * k }, () => MOVED_CARD) })
	}
);

function last_only(): string[] {
	const chunks = streamed();
	return chunks.map((c, i) =>
		i === chunks.length - 1 ? c : c.replaceAll('x-card', 'y-card').replaceAll('x-icon', 'y-icon')
	);
}

function settled_inputs(k: number) {
	return elements(streamed(k)).map((el, i) => {
		const m = mark_with(el, { doc: false, csr: false, all: false, owned: i % 2 === 0 })!;
		return {
			html: scoped([{ name: 'x-card', html: m.html, restored: true }])[0],
			record: m.record
		};
	});
}
