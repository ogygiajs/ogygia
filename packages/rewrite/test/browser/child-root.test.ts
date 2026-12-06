import { expect, test } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import { rewrite_pass, step_of } from '../../src/pass.ts';
import { fake_scoped } from '../fixtures/fake-scoped-render.ts';
import type { ElementRewrite } from '../../src/types.ts';

const SHEET = { key: 'demo-card.shadow', css: 'b{color:rgb(255, 0, 0)}', scope: 'shadow' as const };
const scoped: ElementRewrite = {
	match: 'demo-',
	render: (els) => els.map((el) => ({ html: fake_scoped(el.html), sheets: [SHEET] }))
};
const island = (inner: string) =>
	`<ogygia-region entry="./a.js" data-og-fp="f1">${inner}</ogygia-region>`;

function marks_left(root: ParentNode): string[] {
	const out: string[] = [];
	for (const el of root.querySelectorAll('*')) {
		for (const a of el.attributes)
			if (a.name.startsWith('og-')) out.push(`${el.localName} ${a.name}`);
		if (el.shadowRoot) out.push(...marks_left(el.shadowRoot));
	}
	return out;
}

/** a page rewritten as the server runs it, cut at each `|` into chunks (or read whole by a page
 *  rewrite), its head and body slots filled where the server puts them; loaded in a frame */
async function served(src: string, csr: boolean, paged: boolean) {
	const failed: string[] = [];
	const defs: (ElementRewrite | { page: (html: string) => string })[] = [scoped];
	if (paged) defs.push({ page: (html) => html });
	const pass = rewrite_pass(
		defs.map((d) => step_of(d as ElementRewrite)),
		{ request: new Request('http://x/p'), url: new URL('http://x/p') } as unknown as RequestEvent,
		{ dev: false, failed: (f) => failed.push(`${f.name}: ${f.error}`) }
	);
	const parts = src.split('|');
	let out = '';
	for (let i = 0; i < parts.length; i++) {
		const r = await pass.document(parts[i], {
			csr,
			answer: false,
			head: parts[i].includes('</head>'),
			body: parts[i].includes('</body>'),
			done: i === parts.length - 1
		});
		let html = r.html;
		const h = html.indexOf('</head>');
		if (h !== -1 && r.head) html = html.slice(0, h) + r.head + html.slice(h);
		const b = html.lastIndexOf('</body>');
		if (b !== -1 && r.body) html = html.slice(0, b) + r.body + html.slice(b);
		out += html;
	}
	const frame = document.createElement('iframe');
	const loaded = new Promise((done) => frame.addEventListener('load', done, { once: true }));
	frame.srcdoc = out;
	document.body.append(frame);
	await loaded;
	return { doc: frame.contentDocument!, failed, frame };
}

const CARD =
	'<demo-card>a<div><template shadowrootmode="open"><p>x</p></template></div>b</demo-card>';
const page = (body: string) => `<!doctype html><html><head></head><body>${body}</body></html>`;

test.each([
	['in a region', page(island(CARD)), true],
	['in a region, cut before the card', page(island(`|${CARD}`)), true],
	['outside every region', page(CARD), false]
])(
	'a host whose child <div> has its own declarative shadow root renders: the root is the div’s, which it keeps, %s, chunk by chunk and read whole, Kit-hydrated or not (#2557)',
	async (_name, src, in_region) => {
		for (const csr of [false, true])
			for (const paged of [false, true]) {
				const row = `csr=${csr} paged=${paged}`;
				const { doc, failed, frame } = await served(src, csr, paged);
				expect(failed, row).toEqual([]);
				const card = doc.querySelector('demo-card')!;
				const div = card.querySelector('div:not(.card)')!;
				expect(div.shadowRoot?.innerHTML, row).toBe('<p>x</p>');
				expect(marks_left(doc.body), row).toEqual([]);
				const restored = in_region || csr;
				expect(card.querySelector('.card') === null, row).toBe(restored);
				if (restored) expect(card.textContent, row).toBe('ab');
				frame.remove();
			}
	}
);
