import { afterEach, expect, test } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import { rewrite } from '../../src/index.ts';
import { RESTORE_CALL_FULL, rewrite_pass, step_of } from '../../src/pass.ts';
import { restore } from '../../src/restore.ts';
import { body_end } from '../../../core/src/markup-walk.ts';

const SHORT_CALL_RE = /__og_restore\(document,1,\d+\)<\/script>$/;
import { fake_scoped } from '../fixtures/fake-scoped-render.ts';
import type { ElementRewrite } from '../../src/types.ts';

const SHEET = { key: 'demo-card.shadow', css: 'b{color:rgb(255, 0, 0)}', scope: 'shadow' as const };
const scoped: ElementRewrite = {
	match: 'demo-',
	render: (els) => els.map((el) => ({ html: fake_scoped(el.html), sheets: [SHEET] }))
};
const island = (inner: string) =>
	`<ogygia-region entry="./a.js" data-og-fp="f1">${inner}</ogygia-region>`;

afterEach(() => {
	document.body.innerHTML = '';
	for (const t of Array.from(document.querySelectorAll('[data-og-head]'))) t.remove();
	const w = window as { __og_sheets?: unknown; __og_restore?: unknown };
	w.__og_sheets = undefined;
	w.__og_restore = undefined;
});

test('check(): a region answer restored in a DOM, every host exactly Svelte’s', async () => {
	const r = await rewrite(scoped).check(
		'<demo-card class="own">  Sign in <i title="x">ok</i> </demo-card><demo-link>l</demo-link>'
	);
	expect(r.failed).toEqual([]);
	expect(r.restored).toBe(2);
	expect(r.mismatches).toEqual([]);
	expect(r.dom!.querySelector('[og-h]')).toBeNull();
	const card = r.dom!.querySelector('demo-card')!;
	expect(card.innerHTML).toBe('  Sign in <i title="x">ok</i> ');
	expect(card.shadowRoot!.querySelector('b')!.textContent).toBe('Card title');
});

test('check(): a document, its restored hosts compared with Svelte’s', async () => {
	const r = await rewrite(scoped).check(
		`<!doctype html><html><head></head><body>${island('<demo-card> a <b>b</b> </demo-card>')}</body></html>`,
		{ kind: 'document', csr: false }
	);
	expect(r.mismatches).toEqual([]);
	expect(r.restored).toBe(1);
	expect(r.head.join('')).toContain('data-og-head="demo-card.shadow"');
	expect(r.dom!.querySelector('demo-card')!.innerHTML).toBe(' a <b>b</b> ');
});

test('check(): the roots it restores in its own documents leave no entry in the page’s queues', async () => {
	const g = window as unknown as Record<string, unknown>;
	const queues = () =>
		Object.keys(g).filter(
			(k) => k.startsWith('__og_') && k !== '__og_restore_log' && Array.isArray(g[k])
		);
	for (const k of queues()) g[k] = undefined;
	const steps = rewrite(scoped);
	const region = await steps.check('<demo-card> a </demo-card>');
	const page = await steps.check(
		`<!doctype html><html><head></head><body>${island('<demo-card> b </demo-card>')}</body></html>`,
		{ kind: 'document' }
	);
	expect(region.restored + page.restored).toBe(2);
	for (const k of queues()) expect([k, g[k]]).toEqual([k, []]);
});

test('check(): leaves no trace in the page (no sheet in its cache, no log entry, no head asset, no queued root, no carry hook), and still reports its mismatches', async () => {
	const careless: ElementRewrite = {
		match: 'demo-',
		render: (els) =>
			els.map((el) => ({
				html: fake_scoped(el.html)
					.replace('>ok</i>', '>changed</i>')
					.replace('og-shadow="demo-card.shadow"', 'og-shadow="demo-card.shadow nowhere.sheet"'),
				sheets: [SHEET, { key: 'page.sheet', css: 'p{}', scope: 'page' as const }]
			}))
	};
	const g = window as {
		__og_sheets?: unknown;
		__og_restore_log?: unknown;
		__og_waiting?: unknown;
		__og_carry?: unknown;
	};
	g.__og_sheets = g.__og_restore_log = g.__og_waiting = g.__og_carry = undefined;
	const head = document.head.innerHTML;
	const steps = rewrite(careless);
	const region = await steps.check('<demo-card><i>ok</i></demo-card>');
	const page = await steps.check(
		`<!doctype html><html><head></head><body>${island('<demo-card><i>ok</i></demo-card>')}</body></html>`,
		{ kind: 'document' }
	);
	expect(region.restored + page.restored).toBe(2);
	expect(region.mismatches).toHaveLength(1);
	expect(page.mismatches).toHaveLength(1);
	expect.soft(g.__og_sheets).toBeUndefined();
	expect.soft(g.__og_restore_log).toBeUndefined();
	expect.soft(g.__og_waiting).toBeUndefined();
	expect.soft(g.__og_carry).toBeUndefined();
	expect.soft(document.head.innerHTML).toBe(head);
	expect((page.dom as Document).head.querySelector('[data-og-head="page.sheet"]')).not.toBeNull();
});

test('check(): a render that changes Svelte’s children is named in mismatches', async () => {
	const careless: ElementRewrite = {
		match: 'demo-',
		render: (els) =>
			els.map((el) => ({
				html: fake_scoped(el.html).replace('>ok</i>', '>changed</i>'),
				sheets: [SHEET]
			}))
	};
	const r = await rewrite(careless).check(
		`<!doctype html><html><head></head><body>${island('<demo-card><i>ok</i></demo-card>')}</body></html>`,
		{ kind: 'document' }
	);
	expect(r.mismatches).toHaveLength(1);
	expect(r.mismatches[0]).toContain('ok');
});

/** Each chunk through one document pass, then written into a frame's parser one at a time (scripts
 *  run where the parser is, as in a streamed page); `raw` chunks skip the pass. The frame's hosts. */
async function streamed(chunks: readonly (string | { raw: string })[]): Promise<{
	cards: HTMLElement[];
	calls: string[];
	frame: HTMLIFrameElement;
}> {
	const request = new Request('http://x/');
	const pass = rewrite_pass(
		[step_of(scoped)],
		{ request, url: new URL(request.url) } as RequestEvent,
		{ dev: false }
	);
	const flags = { csr: false, answer: false, head: false, body: false, done: false };
	const frame = document.createElement('iframe');
	document.body.append(frame);
	const doc = frame.contentDocument!;
	doc.open();
	const calls: string[] = [];
	let first = true;
	for (const c of chunks) {
		if (typeof c !== 'string') {
			// oxlint-disable-next-line typescript/no-deprecated -- the one way to hand a parser a streamed page chunk by chunk, scripts run where it stands
			doc.write(c.raw);
			continue;
		}
		const out = await pass.document(c, { ...flags, head: first });
		first = false;
		if (SHORT_CALL_RE.test(out.html)) calls.push('short');
		else if (out.html.endsWith(RESTORE_CALL_FULL)) calls.push('full');
		// oxlint-disable-next-line typescript/no-deprecated -- the one way to hand a parser a streamed page chunk by chunk, scripts run where it stands
		doc.write(out.html);
	}
	doc.close();
	return { cards: Array.from(doc.querySelectorAll<HTMLElement>('demo-card')), calls, frame };
}

test('a later chunk’s host is restored when a script appended a node to the end of <body> while the parser was still inside a wrapper', async () => {
	const { cards, frame } = await streamed([
		'<html><head></head><body><div id="app">',
		{ raw: `<script>document.body.appendChild(document.createElement('aside'))</script>` },
		island('<demo-card> one </demo-card>'),
		island('<demo-card> two </demo-card>'),
		'</div></body></html>'
	]);
	try {
		expect(cards.map((c) => c.innerHTML)).toEqual([' one ', ' two ']);
		for (const c of cards) expect(c.shadowRoot?.querySelector('b')?.textContent).toBe('Card title');
		expect(frame.contentDocument!.querySelector('[og-h]')).toBeNull();
	} finally {
		frame.remove();
	}
});

test('a later chunk’s host a script moved before the last restore is still restored', async () => {
	const { cards, frame } = await streamed([
		'<html><head></head><body><div id="top"></div><div id="app">',
		island('<demo-card> one </demo-card>'),
		`${island('<demo-card> two </demo-card>')}<script>document.getElementById("top").append(document.currentScript.previousElementSibling)</script>`,
		'</div></body></html>'
	]);
	try {
		expect(cards.map((c) => c.innerHTML).sort()).toEqual([' one ', ' two ']);
		expect(frame.contentDocument!.querySelector('[og-h]')).toBeNull();
	} finally {
		frame.remove();
	}
});

test('a later chunk’s stand-in a script moved before the last restore becomes its real element (#2432)', async () => {
	const { frame } = await streamed([
		'<html><head></head><body><div id="top"></div><div id="app">',
		island('<demo-card> one </demo-card>'),
		`${island('<demo-card> two </demo-card>')}<p>Buy <demo-card>now</demo-card></p><script>document.getElementById("top").append(document.currentScript.previousElementSibling)</script>`,
		'</div></body></html>'
	]);
	try {
		const page = frame.contentDocument!;
		expect(page.querySelector('#top p')).not.toBeNull();
		expect(page.querySelector('og-as')).toBeNull();
		expect(page.querySelector('[og-h]')).toBeNull();
	} finally {
		frame.remove();
	}
});

test('a later chunk’s host the parser fosters out of a table, through an element between them, is restored', async () => {
	for (const between of ['div', 'b']) {
		const { cards, frame } = await streamed([
			'<html><head></head><body><table><tbody><tr><td>',
			island('<demo-card> one </demo-card>'),
			'</td></tr>',
			`<${between}>${island('<demo-card> two </demo-card>')}</${between}>`,
			'</tbody></table></body></html>'
		]);
		try {
			expect(cards.map((c) => c.innerHTML).sort(), between).toEqual([' one ', ' two ']);
			expect(frame.contentDocument!.querySelector('[og-h]'), between).toBeNull();
		} finally {
			frame.remove();
		}
	}
});

test('a later chunk’s host after an implied tbody closed by </tbody> is restored', async () => {
	const { cards, frame } = await streamed([
		'<html><head></head><body><table><tr><td>',
		island('<demo-card> one </demo-card>'),
		`</tbody><div>${island('<demo-card> two </demo-card>')}</div>`,
		'</table></body></html>'
	]);
	try {
		expect(cards.map((c) => c.innerHTML).sort()).toEqual([' one ', ' two ']);
		expect(frame.contentDocument!.querySelector('[og-h]')).toBeNull();
	} finally {
		frame.remove();
	}
});

test('chunk by chunk: the first chunk’s restorer and each later chunk’s call restore exactly their hosts, sheets found inline', async () => {
	const request = new Request('http://x/');
	const pass = rewrite_pass(
		[step_of(scoped)],
		{ request, url: new URL(request.url) } as RequestEvent,
		{
			dev: false
		}
	);
	const flags = { csr: false, answer: false, head: false, body: false, done: false };
	await pass.document('<html><head></head><body><p>shell</p>', { ...flags, head: true });
	const one = await pass.document(island('<demo-card> one </demo-card>'), flags);
	const two = await pass.document(island('<demo-card> two </demo-card>'), flags);
	const three = await pass.document('<p>no match</p>', flags);
	expect(three.html).toBe('<p>no match</p>');
	for (const part of [one, two]) {
		const range = document.createRange();
		range.selectNode(document.body);
		document.body.append(range.createContextualFragment(part.html));
	}
	const cards = Array.from(document.querySelectorAll('demo-card'));
	expect(cards.map((c) => c.innerHTML)).toEqual([' one ', ' two ']);
	for (const c of cards) {
		expect(c.shadowRoot!.querySelector('b')!.textContent).toBe('Card title');
		expect(getComputedStyle(c.shadowRoot!.querySelector('b')!).color).toBe('rgb(255, 0, 0)');
	}
	expect(document.querySelector('[og-h]')).toBeNull();
});

test('a host in a shadow root on an element whose name the engine takes for a custom element is restored, in each engine; one it refuses keeps its marks inert (#2529)', async () => {
	for (const name of ['x-a!', 'x-a$b', 'x-a:b']) {
		const page = `<!doctype html><html><head></head><body>${island(
			`<demo-card>a</demo-card><${name}><template shadowrootmode="open"><demo-card>b</demo-card></template></${name}>`
		)}</body></html>`;
		const r = await rewrite(scoped).check(page, { kind: 'document', csr: false });
		const frame = document.createElement('iframe');
		const loaded = new Promise((done) => frame.addEventListener('load', done, { once: true }));
		frame.srcdoc = r.html;
		document.body.append(frame);
		await loaded;
		const doc = frame.contentDocument!;
		const host = doc.getElementsByTagName(name)[0]!;
		const root = host.shadowRoot;
		if (root !== null) {
			const inner = root.querySelector('demo-card')!;
			expect(inner.hasAttribute('og-h'), name).toBe(false);
			expect(inner.innerHTML, name).toBe('b');
		}
		expect(doc.querySelector('ogygia-region > demo-card')!.innerHTML, name).toBe('a');
		frame.remove();
	}
});

test('a <template shadowrootmode> at the top of a region answer stays a plain template in each engine, so the rewrite leaves the host inside it unmarked (#2529)', async () => {
	const answer =
		'<template shadowrootmode="open"><demo-card>b</demo-card></template><demo-card>a</demo-card>';
	const region = document.createElement('ogygia-region');
	region.setHTMLUnsafe(answer);
	const template = region.firstElementChild as HTMLTemplateElement;
	expect(template.localName).toBe('template');
	expect(region.shadowRoot).toBeNull();
	const r = await rewrite(scoped).check(answer);
	const at = r.html.indexOf('<template shadowrootmode');
	const inside = r.html.slice(at, r.html.indexOf('</template>', at));
	expect(inside).toMatch(/^<template shadowrootmode="open"><demo-card[ >]/);
	expect(inside).not.toMatch(/\bog-|<!--og/);
	expect(r.failed).toEqual([]);
	expect(r.restored).toBe(1);
	expect(
		r
			.dom!.querySelector<HTMLTemplateElement>('template[shadowrootmode]')!
			.content.querySelector('[og-h]')
	).toBeNull();
});

/** every og- attribute left on an element in `root`, its own shadow roots included */
function marks_left(root: ParentNode): string[] {
	const out: string[] = [];
	for (const el of root.querySelectorAll('*')) {
		for (const a of el.attributes)
			if (a.name.startsWith('og-')) out.push(`${el.localName} ${a.name}`);
		if (el.shadowRoot) out.push(...marks_left(el.shadowRoot));
	}
	return out;
}

test('a host in a <template shadowrootmode> after </body> of a Kit-hydrated page, which the browser makes body’s shadow root, keeps no marks; the region’s host is restored (#2544)', async () => {
	const page = `<!doctype html><html><head></head><body>${island('<demo-card>a</demo-card>')}</body><template shadowrootmode="open"><demo-card>b</demo-card></template></html>`;
	const r = await rewrite(scoped).check(page, { kind: 'document', csr: true });
	const frame = document.createElement('iframe');
	const loaded = new Promise((done) => frame.addEventListener('load', done, { once: true }));
	frame.srcdoc = r.html;
	document.body.append(frame);
	await loaded;
	const doc = frame.contentDocument!;
	const root = doc.body.shadowRoot!;
	expect(root.querySelector('demo-card')!.textContent).toContain('b');
	expect(marks_left(root)).toEqual([]);
	const card = doc.querySelector('ogygia-region > demo-card')!;
	expect(card.innerHTML).toBe('a');
	expect(card.shadowRoot).not.toBeNull();
	expect(marks_left(doc.body)).toEqual([]);
	frame.remove();
});

test('in a region answer, a host with a declarative shadow root of its own keeps it and is said, not rendered; the host live in that root is restored (#2544)', async () => {
	const answer =
		'<demo-card><template shadowrootmode="open"><demo-card>b</demo-card></template></demo-card>';
	const r = await rewrite(scoped).check(answer);
	expect(r.failed).toEqual([
		{ name: 'demo-card', error: expect.stringMatching(/declarative shadow root of its own/) }
	]);
	expect(r.restored).toBe(1);
	const region = document.createElement('ogygia-region');
	document.body.append(region);
	region.setHTMLUnsafe(r.html);
	expect(restore(region)).toBe(1);
	const outer = region.querySelector('demo-card')!;
	const inner = outer.shadowRoot!.querySelector('demo-card')!;
	expect(inner.innerHTML).toBe('b');
	expect(inner.shadowRoot).not.toBeNull();
	expect(marks_left(region)).toEqual([]);
});

const OWN_ROOT_RE = /declarative shadow root of its own/;
const own_root_rows: [string, string, { open: boolean; inert: boolean }][] = [
	[
		'its root template after a child',
		'<demo-card><span>s</span><template shadowrootmode="open"><demo-card>b</demo-card></template></demo-card>',
		{ open: true, inert: false }
	],
	[
		'a closed root',
		'<demo-card><template shadowrootmode="closed"><demo-card>b</demo-card></template></demo-card>',
		{ open: false, inert: false }
	],
	[
		'two root templates, the second one plain',
		'<demo-card><template shadowrootmode="open"><demo-card>b</demo-card></template><template shadowrootmode="open"><i>x</i></template></demo-card>',
		{ open: true, inert: false }
	],
	[
		'the attribute and its value in upper case',
		'<demo-card><template SHADOWROOTMODE="OPEN"><demo-card>b</demo-card></template></demo-card>',
		{ open: true, inert: false }
	],
	[
		'the host inside a plain template’s content',
		'<template><demo-card><template shadowrootmode="open"><demo-card>b</demo-card></template></demo-card></template>',
		{ open: true, inert: true }
	]
];

/** the outer card of a row, its author's root, and the card inside that root, wherever the row put them */
function own_root_parts(scope: ParentNode, inert: boolean) {
	const box = inert ? scope.querySelector('template')!.content : scope;
	const outer = box.querySelector('demo-card')!;
	return { outer, inner: outer.shadowRoot?.querySelector('demo-card') ?? null };
}

function own_root_kept(
	scope: ParentNode,
	row: { open: boolean; inert: boolean },
	name: string
): void {
	const { outer, inner } = own_root_parts(scope, row.inert);
	expect(outer.classList.contains('sc-demo-card-h'), name).toBe(false);
	expect(outer.hasAttribute('data-title'), name).toBe(false);
	if (!row.open) {
		expect(outer.shadowRoot, name).toBeNull();
		return;
	}
	expect(inner, name).not.toBeNull();
	if (row.inert) {
		expect(inner!.textContent, name).toContain('b');
		expect(marks_left(outer.shadowRoot!), name).toEqual([]);
		return;
	}
	expect(inner!.innerHTML, name).toBe('b');
	expect(inner!.shadowRoot, name).not.toBeNull();
	expect(marks_left(outer.shadowRoot!), name).toEqual([]);
}

test.each(own_root_rows)(
	'a host with a declarative shadow root of its own (%s) keeps it and is said, not rendered, as a region answer and in a page (#2544)',
	async (name, html, row) => {
		const answer = await rewrite(scoped).check(html);
		expect(answer.failed, name).toEqual([
			{ name: 'demo-card', error: expect.stringMatching(OWN_ROOT_RE) }
		]);
		const region = document.createElement('ogygia-region');
		document.body.append(region);
		region.setHTMLUnsafe(answer.html);
		restore(region);
		own_root_kept(region, row, name);
		expect(marks_left(region), name).toEqual([]);
		region.remove();

		const page = `<!doctype html><html><head></head><body>${island(html)}</body></html>`;
		const r = await rewrite(scoped).check(page, { kind: 'document', csr: false });
		expect(r.failed, name).toEqual([
			{ name: 'demo-card', error: expect.stringMatching(OWN_ROOT_RE) }
		]);
		const frame = document.createElement('iframe');
		const loaded = new Promise((done) => frame.addEventListener('load', done, { once: true }));
		frame.srcdoc = r.html;
		document.body.append(frame);
		await loaded;
		const doc = frame.contentDocument!;
		own_root_kept(doc.querySelector('ogygia-region')!, row, name);
		expect(marks_left(doc.body), name).toEqual([]);
		frame.remove();
	}
);

/** a document rewritten chunk by chunk (`|` cuts it) as ogygia runs it: each chunk told whether it
 *  carries `</head>` and `</body>`, and its head and body slots filled in that chunk where the server
 *  puts them; loaded in a frame */
async function served_page(src: string, csr: boolean, paged: boolean) {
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
	let depth = 0;
	for (let i = 0; i < parts.length; i++) {
		const head_at = parts[i].indexOf('</head>');
		const body_at = body_end(parts[i], depth);
		const r = await pass.document(parts[i], {
			csr,
			answer: false,
			head: head_at !== -1,
			body: body_at !== -1,
			done: i === parts.length - 1
		});
		let html = r.html;
		const h = html.indexOf('</head>');
		if (h !== -1 && r.head) html = html.slice(0, h) + r.head + html.slice(h);
		const b = body_end(html, depth);
		if (b !== -1 && r.body) html = html.slice(0, b) + r.body + html.slice(b);
		out += html;
		depth = templates_after(parts[i], depth);
	}
	const frame = document.createElement('iframe');
	const loaded = new Promise((done) => frame.addEventListener('load', done, { once: true }));
	frame.srcdoc = out;
	document.body.append(frame);
	await loaded;
	return { doc: frame.contentDocument!, failed, frame };
}

const TEMPLATE_TAG_RE = /<\/?template[\t\n\f\r />]/gi;
function templates_after(html: string, depth: number): number {
	let open = depth;
	for (const m of html.matchAll(TEMPLATE_TAG_RE))
		open = html.charCodeAt(m.index + 1) === 47 ? Math.max(0, open - 1) : open + 1;
	return open;
}

const IN_REGION = `<!doctype html><html><head></head><body>${island('<demo-card>a</demo-card></body><demo-card>r</demo-card>')}</html>`;

const late_pages: [string, string][] = [
	['a host after </body> inside a region still open', IN_REGION],
	[
		'a host after </body> inside a region still open, cut right after </body>',
		IN_REGION.replace('</body>', '</body>|')
	],
	[
		'a host after </body> inside a region still open, cut before </body>',
		IN_REGION.replace('a</demo-card>', 'a</demo-card>|')
	],
	[
		'a host after </body> inside a region still open, cut inside its text',
		IN_REGION.replace('>r<', '>r|r<')
	],
	[
		'a Kit-hydrated page whose host after </body> gets no plan, ending inside an open template',
		'<!doctype html><html><head></head><body><div><demo-card>k</demo-card></div></body><demo-card>t</demo-card><template>'
	],
	[
		'a page whose only </body> is inside a template',
		'<!doctype html><html><head></head><body><div><template></body></template><demo-card>a</demo-card></div>'
	],
	[
		'a page whose only </body> is inside a template its chunk did not open',
		'<!doctype html><html><head></head><body><div><template>|</body></template><demo-card>a</demo-card></div>'
	],
	[
		'a page with </html> and no </body>',
		'<!doctype html><html><head></head><body><div><demo-card>k</demo-card></div></html><demo-card>t</demo-card>'
	],
	[
		'a page with no </body> at all',
		'<!doctype html><html><head></head><body><div><demo-card>k</demo-card></div><template shadowrootmode="open"><demo-card>b</demo-card></template>'
	]
];

test.each(late_pages)(
	'every host of %s is restored or never planned: none keeps a mark, chunk by chunk and read whole, Kit-hydrated or not (#2548)',
	async (_, src) => {
		for (const csr of [true, false])
			for (const paged of [false, true]) {
				const { doc, frame } = await served_page(src, csr, paged);
				expect(marks_left(doc), `csr=${csr} paged=${paged}`).toEqual([]);
				frame.remove();
			}
	}
);

test('a host whose render would empty the declarative shadow root of a host inside it is said with that reason, and the inner host keeps its root, in a page and as a region answer (#2548)', async () => {
	const inner =
		'<demo-card>x<demo-card><template shadowrootmode="open"><i>AUTH</i></template>y</demo-card></demo-card>';
	const why = /a <demo-card> inside it has a declarative shadow root of its own/;
	for (const paged of [false, true]) {
		const { doc, failed, frame } = await served_page(
			`<!doctype html><html><head></head><body><div>${inner}</div></body></html>`,
			false,
			paged
		);
		expect(failed, `paged=${paged}`).toEqual([expect.stringMatching(why)]);
		const deep = doc.querySelector('demo-card demo-card')!;
		expect(deep.shadowRoot!.innerHTML, `paged=${paged}`).toBe('<i>AUTH</i>');
		frame.remove();
	}
	const answer = await rewrite(scoped).check(inner);
	expect(answer.failed).toEqual([{ name: 'demo-card', error: expect.stringMatching(why) }]);
});

test('an unmatched custom element with its own declarative root inside a host keeps it, and the host renders (#2548)', async () => {
	const inner =
		'<demo-card>x<x-box><template shadowrootmode="open"><i>A</i></template></x-box>y</demo-card>';
	const answer = await rewrite(scoped).check(inner);
	expect(answer.failed).toEqual([]);
	expect(answer.restored).toBe(1);
	const region = document.createElement('ogygia-region');
	document.body.append(region);
	region.setHTMLUnsafe(answer.html);
	expect(restore(region)).toBe(1);
	expect(region.querySelector('x-box')!.shadowRoot!.innerHTML).toBe('<i>A</i>');
	expect(marks_left(region)).toEqual([]);
	region.remove();
});

test('a match test that accepts any name leaves a plain element with its own root inside a host alone: only a custom element is ever a host (#2548)', async () => {
	const any: ElementRewrite = {
		...scoped,
		match: (name) => name === 'demo-card' || name === 'div'
	};
	const answer = await rewrite(any).check(
		'<demo-card>x<div><template shadowrootmode="open"><i>A</i></template></div>y</demo-card>'
	);
	expect(answer.failed).toEqual([]);
	expect(answer.restored).toBe(1);
});
