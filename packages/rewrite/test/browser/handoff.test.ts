// THE HANDOFF OF A RESTORED ROOT, in a real browser (src/restore.ts): how a component that finds the
// restored root already there (`this.shadowRoot ?? this.attachShadow()`, most libraries) gets it —
// `og-handoff="adopt"` (the default: it keeps the server's tree) or `og-handoff="replace"` (the
// server's tree goes at its first write once upgraded) — the `ogygia:restored` event each restored
// host hears once the restore is done, and the sheets an `og-shadow` key may name.
import { afterEach, expect, test, vi } from 'vitest';
import { transformMarkup } from '../../src/reversible.ts';
import { restore, restore_adopt } from '../../src/restore.ts';
import { report_restores } from '../../src/restore-report.ts';

const SHEET = '<template data-og-head="demo-card.shadow">b{color:rgb(255, 0, 0)}</template>';
const doc = (body: string) =>
	`<!doctype html><html><head></head><body><ogygia-region entry="./a.js" data-og-fp="f1">${body}</ogygia-region></body></html>`;

type W = {
	__og_restore_log?: { kind: string; host: string; key?: string }[];
	__og_restored?: unknown[];
	__og_sheets?: unknown;
};
const w = window as W;

afterEach(() => {
	document.body.innerHTML = '';
	for (const t of Array.from(document.head.querySelectorAll('[data-og-head]'))) t.remove();
	w.__og_sheets = undefined;
	w.__og_restored = undefined;
	vi.restoreAllMocks();
});

/** A planned host's render: the server tree before Svelte's children (in a slot), plus `extra` on
 *  the host (`og-handoff`). */
const plan =
	(tag: string, extra = '', sheet = 'demo-card.shadow') =>
	(h: string) =>
		h.replace(
			new RegExp(`(<${tag}[^>]*)>([\\s\\S]*?)</${tag}>`),
			`$1 og-shadow="${sheet}"${extra}><b>server</b><slot>$2</slot></${tag}>`
		);

/** The settled page, its body parsed into this document (the shadow sheet in the head). */
async function page(inner: string, render: (h: string) => string): Promise<void> {
	const s = await transformMarkup(doc(inner), render, { kind: 'document' });
	expect(s.planned).toBeGreaterThan(0);
	document.head.insertAdjacentHTML('beforeend', SHEET);
	document.body.innerHTML = s.html.slice(
		s.html.indexOf('<body>') + 6,
		s.html.lastIndexOf('</body>')
	);
}

/** An answer's markup, restored in its inert fragment (not in the page yet). */
async function answer(inner: string, render: (h: string) => string): Promise<DocumentFragment> {
	const s = await transformMarkup(inner, (h) => SHEET + render(h), { kind: 'region' });
	const tpl = document.createElement('template');
	tpl.innerHTML = s.html;
	restore(tpl.content);
	return tpl.content;
}

/** A component in the shape most libraries have: it renders into the root it finds (the restored
 *  one), else its own, when it connects — next to whatever the root already holds. */
function define_reusing(tag: string, render?: (root: ShadowRoot) => void): void {
	customElements.define(
		tag,
		class extends HTMLElement {
			connectedCallback() {
				const root = this.shadowRoot ?? this.attachShadow({ mode: 'open' });
				if (render) return render(root);
				const own = document.createElement('i');
				own.className = 'own';
				own.textContent = 'own';
				root.append(own, document.createElement('slot'));
			}
		}
	);
}

/** One microtask turn: a mutation observer's callback has run. */
const microtask = () => Promise.resolve();

/** Errors a component's upgrade reports (an upgrade never throws to its caller). */
function upgrade_errors(): { list: unknown[]; stop: () => void } {
	const list: unknown[] = [];
	const heard = (e: ErrorEvent) => {
		list.push(e.error ?? e.message);
		e.preventDefault();
	};
	window.addEventListener('error', heard);
	return { list, stop: () => window.removeEventListener('error', heard) };
}

test('replace: a component that renders into the root it finds replaces the server’s tree at its first write, before the next task; the sheets stay, the light DOM stays Svelte’s', async () => {
	await page(
		'<demo-swap class="own"> hi <i>ok</i></demo-swap>',
		plan('demo-swap', ' og-handoff="replace"')
	);
	expect(restore(document)).toBe(1);
	const host = document.querySelector('demo-swap')!;
	expect(host.hasAttribute('og-handoff')).toBe(false);
	expect(host.shadowRoot!.querySelector('b')!.textContent).toBe('server');
	const errors = upgrade_errors();
	define_reusing('demo-swap');
	errors.stop();
	expect(errors.list).toEqual([]);
	await microtask();
	expect(host.shadowRoot!.innerHTML).toBe('<i class="own">own</i><slot></slot>');
	expect(host.shadowRoot!.adoptedStyleSheets.length).toBe(1);
	expect(host.innerHTML).toBe(' hi <i>ok</i>');
});

test('adopt (no og-handoff, as before): the same component renders next to the server’s tree, which stays and shows twice', async () => {
	await page('<demo-keep> hi </demo-keep>', plan('demo-keep'));
	expect(restore(document)).toBe(1);
	define_reusing('demo-keep');
	await microtask();
	await new Promise((r) => setTimeout(r));
	const root = document.querySelector('demo-keep')!.shadowRoot!;
	expect(root.querySelector('b')!.textContent).toBe('server');
	expect(root.querySelector('i.own')).not.toBeNull();
	expect(root.querySelectorAll('slot').length).toBe(2);
});

test('replace: a node a listener inserts before the upgrade is no handoff; the first write after it is, and the listener’s node stays', async () => {
	await page('<demo-early> hi </demo-early>', plan('demo-early', ' og-handoff="replace"'));
	const on = (e: Event) => {
		const note = document.createElement('span');
		note.className = 'note';
		(e as CustomEvent<{ root: ShadowRoot }>).detail.root.append(note);
	};
	document.addEventListener('ogygia:restored', on);
	try {
		restore(document);
	} finally {
		document.removeEventListener('ogygia:restored', on);
	}
	const root = document.querySelector('demo-early')!.shadowRoot!;
	await microtask();
	await new Promise((r) => setTimeout(r));
	expect(root.querySelector('b')).not.toBeNull();
	expect(root.querySelector('span.note')).not.toBeNull();
	define_reusing('demo-early');
	await microtask();
	expect(root.querySelector('b')).toBeNull();
	expect(root.querySelector('span.note')).not.toBeNull();
	expect(root.querySelector('i.own')).not.toBeNull();
});

test('replace in an answer restored in its inert fragment: inserted, adopted, then the component defined, the server’s tree goes at its first write', async () => {
	const fragment = await answer(
		'<demo-answer-swap> hi </demo-answer-swap>',
		plan('demo-answer-swap', ' og-handoff="replace"')
	);
	document.body.appendChild(fragment);
	restore_adopt();
	const host = document.querySelector('demo-answer-swap')!;
	expect(host.shadowRoot!.querySelector('b')).not.toBeNull();
	define_reusing('demo-answer-swap');
	await microtask();
	expect(host.shadowRoot!.innerHTML).toBe('<i class="own">own</i><slot></slot>');
	expect(host.shadowRoot!.adoptedStyleSheets.length).toBe(1);
	expect(host.innerHTML).toBe(' hi ');
});

test('replace: a component that already cleared the server’s tree itself (replaceChildren) upgrades with no error and keeps what it wrote', async () => {
	await page('<demo-clear> hi </demo-clear>', plan('demo-clear', ' og-handoff="replace"'));
	restore(document);
	const errors = upgrade_errors();
	define_reusing('demo-clear', (root) => {
		const own = document.createElement('i');
		own.textContent = 'cleared';
		root.replaceChildren(own, document.createElement('slot'));
	});
	await microtask();
	errors.stop();
	expect(errors.list).toEqual([]);
	expect(document.querySelector('demo-clear')!.shadowRoot!.innerHTML).toBe(
		'<i>cleared</i><slot></slot>'
	);
});

test('replace: the observer goes at the handoff; a server node put back after it is never removed', async () => {
	await page('<demo-once> hi </demo-once>', plan('demo-once', ' og-handoff="replace"'));
	const disconnect = vi.spyOn(MutationObserver.prototype, 'disconnect');
	restore(document);
	const root = document.querySelector('demo-once')!.shadowRoot!;
	const server = root.querySelector('b')!;
	define_reusing('demo-once');
	await microtask();
	expect(server.isConnected).toBe(false);
	expect(disconnect).toHaveBeenCalledTimes(1);
	root.prepend(server);
	root.append(document.createElement('u'));
	await microtask();
	await new Promise((r) => setTimeout(r));
	expect(root.querySelector('b')).toBe(server);
	expect(disconnect).toHaveBeenCalledTimes(1);
});

test('an og-handoff value neither adopt nor replace is adopt, logged once per element name and said once with its code', async () => {
	w.__og_restore_log = [];
	await page('<demo-odd> a </demo-odd><demo-odd2> b </demo-odd2>', (h) =>
		plan('demo-odd2', ' og-handoff="swap"')(plan('demo-odd', ' og-handoff="swap"')(h))
	);
	document.body.insertAdjacentHTML(
		'beforeend',
		'<demo-odd og-h="7" og-shadow="demo-card.shadow" og-handoff="swap"><b>server</b><slot><!--og-c 7.0 t--> c </slot></demo-odd>'
	);
	expect(restore(document)).toBe(3);
	for (const h of Array.from(document.querySelectorAll('demo-odd, demo-odd2')))
		expect(h.hasAttribute('og-handoff')).toBe(false);
	define_reusing('demo-odd');
	await microtask();
	await new Promise((r) => setTimeout(r));
	expect(document.querySelector('demo-odd')!.shadowRoot!.querySelector('b')).not.toBeNull();
	const log = w.__og_restore_log.filter((e) => e.kind === 'handoff');
	expect(log.map(({ host, key }) => ({ host, key }))).toEqual([
		{ host: 'demo-odd', key: 'swap' },
		{ host: 'demo-odd2', key: 'swap' }
	]);
	const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
	w.__og_restore_log.push({ kind: 'handoff', host: 'demo-odd', key: 'other' });
	report_restores();
	await vi.waitFor(() => expect(said).toHaveBeenCalledTimes(2));
	await new Promise((r) => setTimeout(r, 50));
	const lines = said.mock.calls.map((c) => String(c[0]));
	expect(lines.filter((l) => l.includes('restore_handoff_unknown'))).toHaveLength(2);
	expect(lines.some((l) => l.includes('<demo-odd>'))).toBe(true);
	expect(lines.some((l) => l.includes('<demo-odd2>'))).toBe(true);
	w.__og_restore_log = [];
	report_restores();
});

test('a late host ignores og-handoff: the component’s own root is left as it made it, and the attribute goes', async () => {
	await page('<demo-late-swap> hi </demo-late-swap>', plan('demo-late-swap', ' og-handoff="swap"'));
	w.__og_restore_log = [];
	const host = document.querySelector('demo-late-swap')!;
	const own = host.attachShadow({ mode: 'open' });
	own.innerHTML = '<i>own</i>';
	restore(document);
	expect(host.shadowRoot).toBe(own);
	expect(own.innerHTML).toBe('<i>own</i>');
	expect(host.hasAttribute('og-handoff')).toBe(false);
	expect(w.__og_restore_log.some((e) => e.kind === 'handoff')).toBe(false);
});

test('ogygia:restored: once per restored host, after every host of the restore is done (nested ones too), in restore order, with its root', async () => {
	await page('<demo-outer> a <demo-inner> b </demo-inner></demo-outer>', (h) =>
		plan('demo-outer')(plan('demo-inner')(h))
	);
	const heard: { host: string; tag: string; same: boolean; settled: boolean }[] = [];
	const on = (e: Event) => {
		const { host, root } = (e as CustomEvent<{ host: string; root: ShadowRoot }>).detail;
		const outer = document.querySelector('demo-outer')!;
		const inner = document.querySelector('demo-inner')!;
		const marks = (el: Element) => [...el.attributes].some((a) => a.name.startsWith('og-'));
		heard.push({
			host,
			tag: root.host.localName,
			same: root === root.host.shadowRoot && e.target === root.host,
			settled:
				!!outer.shadowRoot &&
				!!inner.shadowRoot &&
				!marks(outer) &&
				!marks(inner) &&
				inner.parentElement === outer
		});
	};
	document.addEventListener('ogygia:restored', on);
	try {
		expect(restore(document)).toBe(2);
	} finally {
		document.removeEventListener('ogygia:restored', on);
	}
	expect(heard.map((h) => h.tag)).toEqual(['demo-inner', 'demo-outer']);
	expect(heard.every((h) => h.same && h.settled)).toBe(true);
	expect(new Set(heard.map((h) => h.host)).size).toBe(2);
	const twice = heard.length;
	restore(document);
	expect(heard.length).toBe(twice);
});

test('ogygia:restored is composed: a host inside a declarative shadow root the page shipped is heard on the document', async () => {
	const s = await transformMarkup(
		doc(
			'<div class="wrap"><template shadowrootmode="open"><demo-deep> deep </demo-deep></template></div>'
		),
		plan('demo-deep'),
		{ kind: 'document' }
	);
	document.head.insertAdjacentHTML('beforeend', SHEET);
	document.body.setHTMLUnsafe(
		s.html.slice(s.html.indexOf('<body>') + 6, s.html.lastIndexOf('</body>'))
	);
	const roots: ShadowRoot[] = [];
	const on = (e: Event) => roots.push((e as CustomEvent<{ root: ShadowRoot }>).detail.root);
	document.addEventListener('ogygia:restored', on);
	try {
		expect(restore(document)).toBe(1);
	} finally {
		document.removeEventListener('ogygia:restored', on);
	}
	const deep = document.querySelector('.wrap')!.shadowRoot!.querySelector('demo-deep')!;
	expect(roots).toEqual([deep.shadowRoot]);
});

test('ogygia:restored is not heard for a late host or one that cannot have a root', async () => {
	await page('<demo-said> ok </demo-said>', plan('demo-said'));
	document.body.insertAdjacentHTML(
		'beforeend',
		'<demo-late-ev og-h="8" og-shadow="demo-card.shadow"><b>server</b><slot><!--og-c 8.0 t--> late </slot></demo-late-ev>'
	);
	document.body.insertAdjacentHTML(
		'beforeend',
		'<a og-h="9" og-shadow="demo-card.shadow"><b>server</b><slot><!--og-c 9.0 t--> bad </slot></a>'
	);
	document.querySelector('demo-late-ev')!.attachShadow({ mode: 'open' });
	const tags: string[] = [];
	const on = (e: Event) =>
		tags.push((e as CustomEvent<{ root: ShadowRoot }>).detail.root.host.localName);
	document.addEventListener('ogygia:restored', on);
	try {
		expect(restore(document)).toBe(1);
	} finally {
		document.removeEventListener('ogygia:restored', on);
	}
	expect(tags).toEqual(['demo-said']);
});

test('ogygia:restored for an answer: not during the restore of its inert fragment, but at restore_adopt() once it is in the page', async () => {
	const heard: string[] = [];
	const on = (e: Event) =>
		heard.push((e as CustomEvent<{ root: ShadowRoot }>).detail.root.host.localName);
	document.addEventListener('ogygia:restored', on);
	try {
		const fragment = await answer('<demo-ans> hi </demo-ans>', plan('demo-ans'));
		expect(heard).toEqual([]);
		expect(w.__og_restored).toHaveLength(1);
		restore_adopt();
		expect(heard).toEqual([]);
		document.body.appendChild(fragment);
		restore_adopt();
		expect(heard).toEqual(['demo-ans']);
		restore_adopt();
		expect(heard).toEqual(['demo-ans']);
	} finally {
		document.removeEventListener('ogygia:restored', on);
	}
});

test('ogygia:restored for an answer never inserted is dropped after 30 s, like its roots', async () => {
	const fragment = await answer('<demo-gone> hi </demo-gone>', plan('demo-gone'));
	const start = performance.now();
	restore_adopt();
	expect(w.__og_restored).toHaveLength(1);
	vi.spyOn(performance, 'now').mockReturnValue(start + 31_000);
	restore_adopt();
	expect(w.__og_restored).toEqual([]);
	let heard = 0;
	const on = () => heard++;
	document.addEventListener('ogygia:restored', on);
	try {
		document.body.appendChild(fragment);
		restore_adopt();
	} finally {
		document.removeEventListener('ogygia:restored', on);
	}
	expect(heard).toBe(0);
});

test('an og-shadow key may name a page sheet (`<style data-og-head>`): the root adopts it; a key with no sheet at all is still logged', async () => {
	w.__og_restore_log = [];
	await page('<demo-paged> hi </demo-paged>', plan('demo-paged', '', 'page.sheet missing.sheet'));
	document.head.insertAdjacentHTML(
		'beforeend',
		'<style data-og-head="page.sheet">b{color:rgb(0, 128, 0)}</style>'
	);
	expect(restore(document)).toBe(1);
	const root = document.querySelector('demo-paged')!.shadowRoot!;
	expect(root.adoptedStyleSheets.length).toBe(1);
	expect(getComputedStyle(root.querySelector('b')!).color).toBe('rgb(0, 128, 0)');
	expect(w.__og_restore_log.map(({ kind, key }) => ({ kind, key }))).toEqual([
		{ kind: 'sheet', key: 'missing.sheet' }
	]);
});
