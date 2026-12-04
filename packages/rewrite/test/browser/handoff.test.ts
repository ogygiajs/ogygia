// THE HANDOFF OF A RESTORED ROOT, in a real browser (src/restore.ts): how a component that finds the
// restored root already there (`this.shadowRoot ?? this.attachShadow()`, most libraries) gets it —
// `og-handoff="adopt"` (the default: it keeps the server's tree) or `og-handoff="replace"` (the
// server's tree goes at its first write once upgraded) — the `ogygia:restored` event each restored
// host hears once the restore is done, and the sheets an `og-shadow` key may name.
import { afterEach, expect, test, vi } from 'vitest';
import { cdp, server } from 'vitest/browser';
import type {} from '@vitest/browser-playwright';
import { transformMarkup } from '../../src/reversible.ts';
import { restore, restore_adopt } from '../../src/restore.ts';
import { report_restores } from '../../src/restore-report.ts';
import { morph_children } from '../../../core/src/runtime/morph.ts';

const SHEET = '<template data-og-head="demo-card.shadow">b{color:rgb(255, 0, 0)}</template>';
const doc = (body: string) =>
	`<!doctype html><html><head></head><body><ogygia-region entry="./a.js" data-og-fp="f1">${body}</ogygia-region></body></html>`;

type W = {
	__og_restore_log?: { kind: string; host: string; key?: string }[];
	__og_waiting?: unknown[];
	__og_sheets?: unknown;
	__og_replace?: { mo: MutationObserver };
};
const w = window as W;

afterEach(() => {
	w.__og_replace?.mo.disconnect();
	w.__og_replace = undefined;
	document.body.innerHTML = '';
	for (const t of Array.from(document.head.querySelectorAll('[data-og-head]'))) t.remove();
	w.__og_sheets = undefined;
	w.__og_waiting = undefined;
	vi.restoreAllMocks();
});

/** The roots a restore heard `ogygia:restored` for, while `run` runs. */
async function heard_during(run: () => unknown): Promise<ShadowRoot[]> {
	const roots: ShadowRoot[] = [];
	const on = (e: Event) => roots.push((e as CustomEvent<{ root: ShadowRoot }>).detail.root);
	document.addEventListener('ogygia:restored', on);
	try {
		await run();
	} finally {
		document.removeEventListener('ogygia:restored', on);
	}
	return roots;
}

/** A browser without adoptable sheets: each root gets a `<style>` copy instead. */
function no_adoptable_sheets(): void {
	vi.spyOn(ShadowRoot.prototype, 'adoptedStyleSheets', 'get').mockReturnValue(
		undefined as unknown as CSSStyleSheet[]
	);
}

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

type Painting = HTMLElement & { paint(): void };

/** A component that renders only when told (`paint()`): into the root it finds, else its own. */
function define_painting(tag: string): void {
	customElements.define(
		tag,
		class extends HTMLElement {
			paint() {
				const root = this.shadowRoot ?? this.attachShadow({ mode: 'open' });
				const own = document.createElement('i');
				own.textContent = 'own';
				root.append(own);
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

test('an og-handoff value neither adopt nor replace is adopt, logged and said with its code once per element name and value', async () => {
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
	w.__og_restore_log.push(
		{ kind: 'handoff', host: 'demo-odd', key: 'other' },
		{ kind: 'handoff', host: 'demo-odd', key: 'swap' }
	);
	report_restores();
	await vi.waitFor(() => expect(said).toHaveBeenCalledTimes(3));
	await new Promise((r) => setTimeout(r, 50));
	const lines = said.mock.calls.map((c) => String(c[0]));
	expect(lines.filter((l) => l.includes('restore_handoff_unknown'))).toHaveLength(3);
	expect(lines.filter((l) => l.includes('<demo-odd> has og-handoff="swap"'))).toHaveLength(1);
	expect(lines.filter((l) => l.includes('<demo-odd> has og-handoff="other"'))).toHaveLength(1);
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
		expect(w.__og_waiting).toHaveLength(1);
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
	expect(w.__og_waiting).toHaveLength(1);
	vi.spyOn(performance, 'now').mockReturnValue(start + 31_000);
	restore_adopt();
	expect(w.__og_waiting).toEqual([]);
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

// ---- the real ways an answer and a page enter the document: the runtime's morph inserts a COPY
// of each new host (runtime/morph.ts `clone`), its open root copied by `carry_shadows`

/** A region on the page showing its fallback, as a hole answer finds it. */
function region_with_fallback(): HTMLElement {
	const region = document.createElement('div');
	region.innerHTML = '<p>fallback</p>';
	document.body.append(region);
	return region;
}

test('replace in a hole answer the morph places: the copy of the host hears ogygia:restored, and its server tree goes at the first write', async () => {
	const fragment = await answer(
		'<demo-hole-swap> hi </demo-hole-swap>',
		plan('demo-hole-swap', ' og-handoff="replace"')
	);
	const original = fragment.querySelector('demo-hole-swap')!;
	const region = region_with_fallback();
	const roots = await heard_during(() => {
		morph_children(region, Array.from(fragment.childNodes));
		restore_adopt();
	});
	const host = region.querySelector('demo-hole-swap')!;
	expect(host).not.toBe(original);
	expect(roots).toEqual([host.shadowRoot]);
	expect(host.shadowRoot!.querySelector('b')!.textContent).toBe('server');
	expect(host.shadowRoot!.adoptedStyleSheets.length).toBe(1);
	define_reusing('demo-hole-swap');
	await microtask();
	expect(host.shadowRoot!.innerHTML).toBe('<i class="own">own</i><slot></slot>');
	expect(host.innerHTML).toBe(' hi ');
	expect(await heard_during(() => restore_adopt())).toEqual([]);
});

test('nested hosts in a hole answer the morph places: their copies hear ogygia:restored in restore order, innermost first', async () => {
	const fragment = await answer(
		'<demo-hole-out> a <demo-hole-in> b </demo-hole-in></demo-hole-out>',
		(h) => plan('demo-hole-out')(plan('demo-hole-in')(h))
	);
	const region = region_with_fallback();
	const roots = await heard_during(() => {
		morph_children(region, Array.from(fragment.childNodes));
		restore_adopt();
	});
	expect(roots.map((r) => r.host.localName)).toEqual(['demo-hole-in', 'demo-hole-out']);
	expect(roots.every((r) => r.host.isConnected && r.host.ownerDocument === document)).toBe(true);
});

test('adopt in a hole answer the morph places: the copy hears ogygia:restored once, the original never', async () => {
	const fragment = await answer('<demo-hole-keep> hi </demo-hole-keep>', plan('demo-hole-keep'));
	const region = region_with_fallback();
	const roots = await heard_during(() => {
		morph_children(region, Array.from(fragment.childNodes));
		restore_adopt();
	});
	const host = region.querySelector('demo-hole-keep')!;
	expect(roots).toEqual([host.shadowRoot]);
	const start = performance.now();
	vi.spyOn(performance, 'now').mockReturnValue(start + 31_000);
	expect(await heard_during(() => restore_adopt())).toEqual([]);
	expect(w.__og_waiting).toEqual([]);
});

test('replace in an incoming page the router morphs in: the copy hears ogygia:restored, and its server tree goes at the first write', async () => {
	const s = await transformMarkup(
		doc('<demo-nav-swap> hi </demo-nav-swap>'),
		plan('demo-nav-swap', ' og-handoff="replace"'),
		{ kind: 'document' }
	);
	// oxlint-disable-next-line ogygia/html-sink -- the incoming page, parsed as the router parses it: a document of its own, never run
	const incoming = new DOMParser().parseFromString(s.html, 'text/html');
	incoming.head.insertAdjacentHTML('beforeend', SHEET);
	expect(restore(incoming)).toBe(1);
	const live = document.createElement('main');
	live.innerHTML = '<p>the page we leave</p>';
	document.body.append(live);
	const roots = await heard_during(() => {
		morph_children(live, Array.from(incoming.body.childNodes));
		restore_adopt();
	});
	const host = live.querySelector('demo-nav-swap')!;
	expect(host.ownerDocument).toBe(document);
	expect(roots).toEqual([host.shadowRoot]);
	expect(host.shadowRoot!.adoptedStyleSheets.length).toBe(1);
	define_reusing('demo-nav-swap');
	await microtask();
	expect(host.shadowRoot!.innerHTML).toBe('<i class="own">own</i><slot></slot>');
});

test('the copy’s handoff names the copies of the server nodes still in the root at the copy: one already gone stays gone, a node another added stays', async () => {
	const fragment = await answer(
		'<demo-hole-map> hi </demo-hole-map>',
		plan('demo-hole-map', ' og-handoff="replace"')
	);
	const root = fragment.querySelector('demo-hole-map')!.shadowRoot!;
	root.querySelector('slot')!.remove();
	const added = document.createElement('u');
	added.textContent = 'added';
	root.prepend(added);
	const region = region_with_fallback();
	morph_children(region, Array.from(fragment.childNodes));
	restore_adopt();
	const copy = region.querySelector('demo-hole-map')!.shadowRoot!;
	expect(copy.innerHTML).toBe('<u>added</u><b>server</b>');
	define_reusing('demo-hole-map');
	await microtask();
	expect(copy.innerHTML).toBe('<u>added</u><i class="own">own</i><slot></slot>');
});

test('a bare or empty og-handoff is adopt, logged with its empty value once per element name, and said with its code', async () => {
	w.__og_restore_log = [];
	await page('<demo-bare> a </demo-bare><demo-bare> b </demo-bare>', (h) =>
		h.replace(
			/(<demo-bare[^>]*)>([\s\S]*?)<\/demo-bare>/g,
			'$1 og-shadow="demo-card.shadow" og-handoff><b>server</b><slot>$2</slot></demo-bare>'
		)
	);
	expect(restore(document)).toBe(2);
	const log = w.__og_restore_log.filter((e) => e.kind === 'handoff');
	expect(log.map(({ host, key }) => ({ host, key }))).toEqual([{ host: 'demo-bare', key: '' }]);
	const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
	report_restores();
	await vi.waitFor(() => expect(said).toHaveBeenCalledTimes(1));
	expect(String(said.mock.calls[0][0])).toContain('restore_handoff_unknown');
	expect(String(said.mock.calls[0][0])).toContain('og-handoff=""');
	w.__og_restore_log = [];
	report_restores();
});

test('replace: a node an ogygia:restored listener adds is never the component’s, even when the element is defined in the same task', async () => {
	await page('<demo-c2> hi </demo-c2>', plan('demo-c2', ' og-handoff="replace"'));
	const later: (() => void)[] = [];
	const roots = await heard_during(() => {
		const on = (e: Event) => {
			const style = document.createElement('style');
			style.textContent = 'u{}';
			(e as CustomEvent<{ root: ShadowRoot }>).detail.root.append(style);
		};
		document.addEventListener('ogygia:restored', on);
		try {
			restore(document);
		} finally {
			document.removeEventListener('ogygia:restored', on);
		}
		customElements.define(
			'demo-c2',
			class extends HTMLElement {
				connectedCallback() {
					later.push(() => {
						const own = document.createElement('i');
						own.textContent = 'own';
						this.shadowRoot!.append(own);
					});
				}
			}
		);
	});
	const root = document.querySelector('demo-c2')!.shadowRoot!;
	expect(roots).toEqual([root]);
	await microtask();
	await new Promise((r) => setTimeout(r));
	expect(root.querySelector('b')).not.toBeNull();
	expect(root.querySelector('style')).not.toBeNull();
	for (const f of later) f();
	await microtask();
	expect(root.querySelector('b')).toBeNull();
	expect(root.querySelector('style')).not.toBeNull();
	expect(root.querySelector('i')!.textContent).toBe('own');
});

test('replace: on an element defined before the restore (its component makes its root later), a listener’s node leaves the server’s tree; the component’s own render replaces it', async () => {
	customElements.define(
		'demo-lazy',
		class extends HTMLElement {
			paint() {
				const root = this.shadowRoot ?? this.attachShadow({ mode: 'open' });
				const own = document.createElement('i');
				own.textContent = 'own';
				root.append(own);
			}
		}
	);
	await page('<demo-lazy> hi </demo-lazy>', plan('demo-lazy', ' og-handoff="replace"'));
	const host = document.querySelector('demo-lazy') as HTMLElement & { paint(): void };
	expect(host.matches(':defined')).toBe(true);
	const on = (e: Event) =>
		(e as CustomEvent<{ root: ShadowRoot }>).detail.root.append(document.createElement('style'));
	document.addEventListener('ogygia:restored', on);
	try {
		expect(restore(document)).toBe(1);
	} finally {
		document.removeEventListener('ogygia:restored', on);
	}
	const root = host.shadowRoot!;
	await microtask();
	await new Promise((r) => setTimeout(r));
	expect(root.querySelector('b')).not.toBeNull();
	host.paint();
	await microtask();
	expect(root.querySelector('b')).toBeNull();
	expect(root.querySelector('style')).not.toBeNull();
	expect(root.querySelector('i')).not.toBeNull();
});

test('replace with fallback <style> sheets (no adoptable sheets): the server’s tree goes, the sheets stay', async () => {
	no_adoptable_sheets();
	await page('<demo-styled> hi </demo-styled>', plan('demo-styled', ' og-handoff="replace"'));
	expect(restore(document)).toBe(1);
	const root = document.querySelector('demo-styled')!.shadowRoot!;
	expect(root.querySelectorAll('style').length).toBe(1);
	define_reusing('demo-styled');
	await microtask();
	expect(root.querySelector('b')).toBeNull();
	expect(root.innerHTML).toBe(
		'<style>b{color:rgb(255, 0, 0)}</style><i class="own">own</i><slot></slot>'
	);
});

test('a sheet’s media applies to the roots that adopt it: a print sheet does not paint on screen, adopted or as a <style> copy', async () => {
	const PRINT =
		'<template data-og-head="print.sheet" media="print">b{color:rgb(0, 0, 255)}</template>';
	await page('<demo-print> hi </demo-print>', plan('demo-print', '', 'print.sheet'));
	document.head.insertAdjacentHTML('beforeend', PRINT);
	expect(restore(document)).toBe(1);
	const root = document.querySelector('demo-print')!.shadowRoot!;
	expect(root.adoptedStyleSheets.length).toBe(1);
	expect(root.adoptedStyleSheets[0].media.mediaText).toBe('print');
	expect(getComputedStyle(root.querySelector('b')!).color).not.toBe('rgb(0, 0, 255)');

	document.body.innerHTML = '';
	w.__og_sheets = undefined;
	no_adoptable_sheets();
	await page('<demo-print2> hi </demo-print2>', plan('demo-print2', '', 'print.sheet'));
	expect(restore(document)).toBe(1);
	const copy = document.querySelector('demo-print2')!.shadowRoot!.querySelector('style')!;
	expect(copy.getAttribute('media')).toBe('print');
	expect(
		getComputedStyle(document.querySelector('demo-print2')!.shadowRoot!.querySelector('b')!).color
	).not.toBe('rgb(0, 0, 255)');
});

test('a page sheet a region answer carries inline goes to the head at the restore’s first step, and a host of the answer that names it adopts it', async () => {
	const s = await transformMarkup(
		'<demo-ans-page> hi </demo-ans-page>',
		(h) =>
			`<style data-og-head="ans.page">b{color:rgb(0, 128, 0)}</style>${plan('demo-ans-page', '', 'ans.page')(h)}`,
		{ kind: 'region' }
	);
	const tpl = document.createElement('template');
	tpl.innerHTML = s.html;
	restore(tpl.content);
	expect(document.head.querySelector('style[data-og-head="ans.page"]')).not.toBeNull();
	expect(tpl.content.querySelector('style')).toBeNull();
	const region = region_with_fallback();
	morph_children(region, Array.from(tpl.content.childNodes));
	restore_adopt();
	const root = region.querySelector('demo-ans-page')!.shadowRoot!;
	expect(root.adoptedStyleSheets.length).toBe(1);
	expect(getComputedStyle(root.querySelector('b')!).color).toBe('rgb(0, 128, 0)');
});

// ---- an element ALREADY defined when its answer or page goes in (the usual case after the page
// loads): going in upgrades it, and a component that writes as it connects writes before
// restore_adopt() runs

/** A component already defined, that renders into the root it finds as it connects, at once. */
function define_writing_now(tag: string): void {
	define_reusing(tag);
	expect(customElements.get(tag)).toBeDefined();
}

test('replace in a hole answer the morph places, its element already defined and writing as it connects: the server’s tree goes, and ogygia:restored sees the component’s render alone', async () => {
	define_writing_now('demo-now-morph');
	const fragment = await answer(
		'<demo-now-morph> hi </demo-now-morph>',
		plan('demo-now-morph', ' og-handoff="replace"')
	);
	const region = region_with_fallback();
	const seen: string[] = [];
	const on = (e: Event) =>
		seen.push((e as CustomEvent<{ root: ShadowRoot }>).detail.root.innerHTML);
	document.addEventListener('ogygia:restored', on);
	try {
		morph_children(region, Array.from(fragment.childNodes));
		restore_adopt();
	} finally {
		document.removeEventListener('ogygia:restored', on);
	}
	const root = region.querySelector('demo-now-morph')!.shadowRoot!;
	expect(seen).toEqual(['<i class="own">own</i><slot></slot>']);
	await microtask();
	expect(root.innerHTML).toBe('<i class="own">own</i><slot></slot>');
	expect(root.adoptedStyleSheets.length).toBe(1);
});

test('replace in a hole answer inserted as it is, its element already defined and writing as it connects: the server’s tree goes', async () => {
	define_writing_now('demo-now-insert');
	const fragment = await answer(
		'<demo-now-insert> hi </demo-now-insert>',
		plan('demo-now-insert', ' og-handoff="replace"')
	);
	const region = region_with_fallback();
	region.replaceChildren(fragment);
	restore_adopt();
	const root = region.querySelector('demo-now-insert')!.shadowRoot!;
	expect(root.innerHTML).toBe('<i class="own">own</i><slot></slot>');
	await microtask();
	await new Promise((r) => setTimeout(r));
	expect(root.innerHTML).toBe('<i class="own">own</i><slot></slot>');
});

test('replace in an incoming page swapped in whole, its element already defined and writing as it connects: the server’s tree goes', async () => {
	define_writing_now('demo-now-swap');
	const s = await transformMarkup(
		doc('<demo-now-swap> hi </demo-now-swap>'),
		plan('demo-now-swap', ' og-handoff="replace"'),
		{ kind: 'document' }
	);
	// oxlint-disable-next-line ogygia/html-sink -- the incoming page, parsed as the router parses it: a document of its own, never run
	const incoming = new DOMParser().parseFromString(s.html, 'text/html');
	incoming.head.insertAdjacentHTML('beforeend', SHEET);
	expect(restore(incoming)).toBe(1);
	const live = document.createElement('main');
	document.body.append(live);
	live.append(...Array.from(incoming.body.childNodes));
	restore_adopt();
	expect(live.querySelector('demo-now-swap')!.shadowRoot!.innerHTML).toBe(
		'<i class="own">own</i><slot></slot>'
	);
});

test('a component that always calls attachShadow() in its constructor, defined after a hole answer the morph placed: its root is the restored one, emptied, and nothing throws', async () => {
	const fragment = await answer('<demo-always> hi </demo-always>', plan('demo-always'));
	const region = region_with_fallback();
	morph_children(region, Array.from(fragment.childNodes));
	restore_adopt();
	const host = region.querySelector('demo-always')!;
	const restored = host.shadowRoot!;
	expect(restored.querySelector('b')!.textContent).toBe('server');
	const errors = upgrade_errors();
	customElements.define(
		'demo-always',
		class extends HTMLElement {
			constructor() {
				super();
				this.attachShadow({ mode: 'open' }).append(document.createElement('em'));
			}
		}
	);
	errors.stop();
	expect(errors.list).toEqual([]);
	expect(host.shadowRoot).toBe(restored);
	expect(restored.innerHTML).toBe('<em></em>');
	expect(restored.adoptedStyleSheets.length).toBe(1);
});

test('an incoming page restored while a hole answer’s restore_adopt() runs before it goes in (the router awaits between): its hosts keep waiting, and swapped in they get their sheets and ogygia:restored', async () => {
	const s = await transformMarkup(
		doc('<demo-gap-swap> hi </demo-gap-swap>'),
		plan('demo-gap-swap', ' og-handoff="replace"'),
		{ kind: 'document' }
	);
	// oxlint-disable-next-line ogygia/html-sink -- the incoming page, parsed as the router parses it: a document of its own, never run
	const incoming = new DOMParser().parseFromString(s.html, 'text/html');
	incoming.head.insertAdjacentHTML('beforeend', SHEET);
	expect(restore(incoming)).toBe(1);
	restore_adopt();
	const live = document.createElement('main');
	document.body.append(live);
	live.append(...Array.from(incoming.body.childNodes));
	const roots = await heard_during(() => restore_adopt());
	const host = live.querySelector('demo-gap-swap')!;
	expect(roots).toEqual([host.shadowRoot]);
	expect(host.shadowRoot!.adoptedStyleSheets.length).toBe(1);
});

test('an incoming page restored while a hole answer’s restore_adopt() runs before it goes in: morphed in, its copies get their sheets and ogygia:restored, in restore order', async () => {
	const s = await transformMarkup(
		doc('<demo-gap-a> a <demo-gap-b> b </demo-gap-b></demo-gap-a>'),
		(h) => plan('demo-gap-a')(plan('demo-gap-b')(h)),
		{ kind: 'document' }
	);
	// oxlint-disable-next-line ogygia/html-sink -- the incoming page, parsed as the router parses it: a document of its own, never run
	const incoming = new DOMParser().parseFromString(s.html, 'text/html');
	incoming.head.insertAdjacentHTML('beforeend', SHEET);
	expect(restore(incoming)).toBe(2);
	restore_adopt();
	const live = document.createElement('main');
	document.body.append(live);
	const roots = await heard_during(() => {
		morph_children(live, Array.from(incoming.body.childNodes));
		restore_adopt();
	});
	expect(roots.map((r) => r.host.localName)).toEqual(['demo-gap-b', 'demo-gap-a']);
	expect(roots.every((r) => r.host.ownerDocument === document)).toBe(true);
	expect(roots.map((r) => r.adoptedStyleSheets.length)).toEqual([1, 1]);
});

test('replace: a node another script adds to the root while the element is not defined is no handoff; the component’s first write once defined is', async () => {
	await page('<demo-undef> hi </demo-undef>', plan('demo-undef', ' og-handoff="replace"'));
	expect(restore(document)).toBe(1);
	const root = document.querySelector('demo-undef')!.shadowRoot!;
	root.append(document.createElement('u'));
	await microtask();
	await new Promise((r) => setTimeout(r));
	expect(root.querySelector('b')).not.toBeNull();
	define_reusing('demo-undef');
	await microtask();
	expect(root.querySelector('b')).toBeNull();
	expect(root.querySelector('u')).not.toBeNull();
});

test('ogygia:restored: the root its listener gets has its sheets already, in the page and for an answer', async () => {
	const at_event: number[] = [];
	const on = (e: Event) =>
		at_event.push((e as CustomEvent<{ root: ShadowRoot }>).detail.root.adoptedStyleSheets.length);
	document.addEventListener('ogygia:restored', on);
	try {
		await page('<demo-sheet-ev> hi </demo-sheet-ev>', plan('demo-sheet-ev'));
		expect(restore(document)).toBe(1);
		const fragment = await answer('<demo-sheet-ans> hi </demo-sheet-ans>', plan('demo-sheet-ans'));
		morph_children(region_with_fallback(), Array.from(fragment.childNodes));
		restore_adopt();
	} finally {
		document.removeEventListener('ogygia:restored', on);
	}
	expect(at_event).toEqual([1, 1]);
});

test('replace, the limit: a listener that defines the element, whose component writes as it connects: that write is the listener’s, and the server’s tree stays', async () => {
	await page('<demo-ev-def> hi </demo-ev-def>', plan('demo-ev-def', ' og-handoff="replace"'));
	const on = () => {
		if (!customElements.get('demo-ev-def')) define_reusing('demo-ev-def');
	};
	document.addEventListener('ogygia:restored', on);
	try {
		expect(restore(document)).toBe(1);
	} finally {
		document.removeEventListener('ogygia:restored', on);
	}
	const root = document.querySelector('demo-ev-def')!.shadowRoot!;
	await microtask();
	await new Promise((r) => setTimeout(r));
	expect(root.querySelector('b')).not.toBeNull();
	expect(root.querySelector('i.own')).not.toBeNull();
});

test('replace: a listener that defines the element after the event (queueMicrotask), whose component writes as it connects: the server’s tree goes', async () => {
	await page(
		'<demo-ev-def-late> hi </demo-ev-def-late>',
		plan('demo-ev-def-late', ' og-handoff="replace"')
	);
	const on = () => queueMicrotask(() => define_reusing('demo-ev-def-late'));
	document.addEventListener('ogygia:restored', on);
	try {
		expect(restore(document)).toBe(1);
	} finally {
		document.removeEventListener('ogygia:restored', on);
	}
	const root = document.querySelector('demo-ev-def-late')!.shadowRoot!;
	await microtask();
	await microtask();
	expect(root.innerHTML).toBe('<i class="own">own</i><slot></slot>');
});

test('replace: a listener that adds a node and defines an element whose component renders later: the node is the listener’s, and the server’s tree stays until the component’s first write', async () => {
	await page(
		'<demo-ev-def-lazy> hi </demo-ev-def-lazy>',
		plan('demo-ev-def-lazy', ' og-handoff="replace"')
	);
	const on = (e: Event) => {
		(e as CustomEvent<{ root: ShadowRoot }>).detail.root.append(document.createElement('style'));
		define_painting('demo-ev-def-lazy');
	};
	document.addEventListener('ogygia:restored', on);
	try {
		expect(restore(document)).toBe(1);
	} finally {
		document.removeEventListener('ogygia:restored', on);
	}
	const host = document.querySelector('demo-ev-def-lazy') as Painting;
	const root = host.shadowRoot!;
	await microtask();
	await new Promise((r) => setTimeout(r));
	expect(root.querySelector('b')).not.toBeNull();
	host.paint();
	await microtask();
	expect(root.querySelector('b')).toBeNull();
	expect(root.querySelector('style')).not.toBeNull();
	expect(root.querySelector('i')).not.toBeNull();
});

test('replace: an element defined before the restore whose listener makes it render after the event (queueMicrotask): the server’s tree goes', async () => {
	define_painting('demo-paint-late');
	await page(
		'<demo-paint-late> hi </demo-paint-late>',
		plan('demo-paint-late', ' og-handoff="replace"')
	);
	const on = (e: Event) => {
		const host = e.target as Painting;
		queueMicrotask(() => host.paint());
	};
	document.addEventListener('ogygia:restored', on);
	try {
		expect(restore(document)).toBe(1);
	} finally {
		document.removeEventListener('ogygia:restored', on);
	}
	const root = document.querySelector('demo-paint-late')!.shadowRoot!;
	await microtask();
	await microtask();
	expect(root.innerHTML).toBe('<i>own</i>');
});

test('replace, the limit: an element defined before the restore whose listener makes it render during the event: that render is the listener’s, and the server’s tree stays', async () => {
	define_painting('demo-paint-now');
	await page(
		'<demo-paint-now> hi </demo-paint-now>',
		plan('demo-paint-now', ' og-handoff="replace"')
	);
	const on = (e: Event) => (e.target as Painting).paint();
	document.addEventListener('ogygia:restored', on);
	try {
		expect(restore(document)).toBe(1);
	} finally {
		document.removeEventListener('ogygia:restored', on);
	}
	const root = document.querySelector('demo-paint-now')!.shadowRoot!;
	await microtask();
	await new Promise((r) => setTimeout(r));
	expect(root.querySelector('b')).not.toBeNull();
	expect(root.querySelector('i')).not.toBeNull();
});

test.each([
	['siblings', (a: string, b: string) => `<${a}> a </${a}><${b}> b </${b}>`],
	['nested', (a: string, b: string) => `<${a}> a <${b}> b </${b}></${a}>`]
])(
	'replace, %s: an element defined before the restore that renders during ANOTHER host’s ogygia:restored listener hands off',
	async (name, markup) => {
		const a = `demo-other-a-${name}`;
		const b = `demo-other-b-${name}`;
		define_painting(b);
		await page(markup(a, b), (h) =>
			plan(a, ' og-handoff="replace"')(plan(b, ' og-handoff="replace"')(h))
		);
		const on = (e: Event) => {
			if ((e.target as Element).localName === a) (document.querySelector(b) as Painting).paint();
		};
		document.addEventListener('ogygia:restored', on);
		try {
			expect(restore(document)).toBe(2);
		} finally {
			document.removeEventListener('ogygia:restored', on);
		}
		const root_b = document.querySelector(b)!.shadowRoot!;
		const root_a = document.querySelector(a)!.shadowRoot!;
		await microtask();
		expect(root_b.innerHTML).toBe('<i>own</i>');
		expect(root_a.querySelector('b')).not.toBeNull();
	}
);

test('replace: an element defined before the restore that renders during an EARLIER host’s ogygia:restored listener, its own event still to come, hands off', async () => {
	define_painting('demo-ahead-a');
	await page('<demo-ahead-a> a </demo-ahead-a><demo-ahead-b> b </demo-ahead-b>', (h) =>
		plan('demo-ahead-a', ' og-handoff="replace"')(plan('demo-ahead-b', ' og-handoff="replace"')(h))
	);
	const order: string[] = [];
	const on = (e: Event) => {
		order.push((e.target as Element).localName);
		if (order.length === 1) (document.querySelector('demo-ahead-a') as Painting).paint();
	};
	document.addEventListener('ogygia:restored', on);
	try {
		expect(restore(document)).toBe(2);
	} finally {
		document.removeEventListener('ogygia:restored', on);
	}
	expect(order).toEqual(['demo-ahead-b', 'demo-ahead-a']);
	const root_a = document.querySelector('demo-ahead-a')!.shadowRoot!;
	const root_b = document.querySelector('demo-ahead-b')!.shadowRoot!;
	await microtask();
	expect(root_a.innerHTML).toBe('<i>own</i>');
	expect(root_b.querySelector('b')).not.toBeNull();
});

test('an answer restored but never placed goes 30 s after its restore, though no restore_adopt() ran in between', async () => {
	const start = performance.now();
	vi.spyOn(performance, 'now').mockReturnValue(start);
	await answer('<demo-gone-early> hi </demo-gone-early>', plan('demo-gone-early'));
	expect(w.__og_waiting).toHaveLength(1);
	vi.spyOn(performance, 'now').mockReturnValue(start + 31_000);
	restore_adopt();
	expect(w.__og_waiting).toEqual([]);
});

test('the morph keeps the live host of a second answer: that answer’s record waits with no event, and goes after 30 s', async () => {
	const region = region_with_fallback();
	region.replaceChildren(await answer('<demo-kept> one </demo-kept>', plan('demo-kept')));
	restore_adopt();
	const live = region.querySelector('demo-kept')!;
	const start = performance.now();
	const second = await answer('<demo-kept> two </demo-kept>', plan('demo-kept'));
	const roots = await heard_during(() => {
		morph_children(region, Array.from(second.childNodes));
		restore_adopt();
	});
	expect(region.querySelector('demo-kept')).toBe(live);
	expect(roots).toEqual([]);
	expect(w.__og_waiting).toHaveLength(1);
	vi.spyOn(performance, 'now').mockReturnValue(start + 31_000);
	restore_adopt();
	expect(w.__og_waiting).toEqual([]);
});

test('a component that always calls attachShadow() in its constructor, ALREADY defined when the morph places its hole answer: it gets the restored root emptied, with its sheets, and nothing throws', async () => {
	customElements.define(
		'demo-always-def',
		class extends HTMLElement {
			constructor() {
				super();
				this.attachShadow({ mode: 'open' }).append(document.createElement('em'));
			}
		}
	);
	const fragment = await answer('<demo-always-def> a </demo-always-def>', plan('demo-always-def'));
	const region = region_with_fallback();
	const errors = upgrade_errors();
	const roots = await heard_during(() => {
		morph_children(region, Array.from(fragment.childNodes));
		restore_adopt();
	});
	errors.stop();
	expect(errors.list).toEqual([]);
	const host = region.querySelector('demo-always-def')!;
	expect(host.matches(':defined')).toBe(true);
	expect(roots).toEqual([host.shadowRoot]);
	expect(host.shadowRoot!.innerHTML).toBe('<em></em>');
	expect(host.shadowRoot!.adoptedStyleSheets.length).toBe(1);
	expect(host.innerHTML).toBe(' a ');
});

test('a page with an element whose id is __og_carry: the restorer installs its own over it, and the morph’s copy of a host hears ogygia:restored', async () => {
	const g = window as { __og_carry?: unknown };
	const had = g.__og_carry;
	delete g.__og_carry;
	try {
		document.body.innerHTML = '<div id="__og_carry"></div>';
		expect(g.__og_carry).toBeInstanceOf(Element);
		const fragment = await answer(
			'<demo-named-carry> a </demo-named-carry>',
			plan('demo-named-carry')
		);
		expect(typeof g.__og_carry).toBe('function');
		const region = region_with_fallback();
		const roots = await heard_during(() => {
			morph_children(region, Array.from(fragment.childNodes));
			restore_adopt();
		});
		expect(roots).toEqual([region.querySelector('demo-named-carry')!.shadowRoot]);
	} finally {
		g.__og_carry = had;
	}
});

test('a page with an element named after each of the restorer’s data globals: the report, the restore of the page, an answer’s restore and the morph that places it all work', async () => {
	const names = [
		'__og_sheets',
		'__og_class_watch',
		'__og_rendered',
		'__og_waiting',
		'__og_inert',
		'__og_restore_log'
	];
	const g = window as unknown as Record<string, unknown>;
	const had = names.map((n) => [n, g[n]] as const);
	for (const n of names) delete g[n];
	const csr = document.createElement('meta');
	csr.name = 'ogygia-csr';
	csr.content = 'true';
	document.head.append(csr);
	try {
		await page('<demo-named-a> a </demo-named-a><demo-named-b> b </demo-named-b>', (h) =>
			plan('demo-named-a')(plan('demo-named-b', '', 'missing.sheet')(h))
		);
		document.body.insertAdjacentHTML(
			'beforeend',
			names.map((n) => `<div id="${n}"></div>`).join('')
		);
		for (const n of names) expect(g[n]).toBeInstanceOf(Element);
		report_restores();
		expect(restore(document)).toBe(2);
		const a = document.querySelector('demo-named-a')!;
		expect(a.shadowRoot!.adoptedStyleSheets.length).toBe(1);
		expect(a.innerHTML).toBe(' a ');
		expect(document.querySelector('demo-named-b')!.shadowRoot!.querySelector('b')).not.toBeNull();
		expect(
			(g.__og_restore_log as { kind: string; key?: string }[]).map(({ kind, key }) => ({
				kind,
				key
			}))
		).toEqual([{ kind: 'sheet', key: 'missing.sheet' }]);
		const fragment = await answer('<demo-named-c> c </demo-named-c>', plan('demo-named-c'));
		const region = region_with_fallback();
		const roots = await heard_during(() => {
			morph_children(region, Array.from(fragment.childNodes));
			restore_adopt();
		});
		const c = region.querySelector('demo-named-c')!;
		expect(roots).toEqual([c.shadowRoot]);
		expect(c.shadowRoot!.adoptedStyleSheets.length).toBe(1);
		expect(c.innerHTML).toBe(' c ');
	} finally {
		csr.remove();
		for (const [n, v] of had) g[n] = v;
	}
});

type Handoff = {
	type: string;
	host: string;
	root: ShadowRoot;
	composed: boolean;
	bubbles: boolean;
	server: boolean;
	painted: boolean;
};

/** Each `ogygia:handoff` the document hears while `run` runs, with what the root held then. */
async function handoffs_during(run: () => unknown): Promise<Handoff[]> {
	const heard: Handoff[] = [];
	let painted = false;
	const frame = requestAnimationFrame(() => (painted = true));
	const on = (e: Event) => {
		const { host, root } = (e as CustomEvent<{ host: string; root: ShadowRoot }>).detail;
		heard.push({
			type: e.type,
			host,
			root,
			composed: e.composed,
			bubbles: e.bubbles,
			server: root.querySelector('b') !== null,
			painted
		});
	};
	document.addEventListener('ogygia:handoff', on);
	try {
		await run();
	} finally {
		document.removeEventListener('ogygia:handoff', on);
		cancelAnimationFrame(frame);
	}
	return heard;
}

test('ogygia:handoff: a replace host hears it once, right after its server tree goes and before paint, with { host, root }', async () => {
	await page('<demo-told> hi </demo-told>', plan('demo-told', ' og-handoff="replace"'));
	restore(document);
	const host = document.querySelector('demo-told')!;
	const heard = await handoffs_during(async () => {
		define_reusing('demo-told');
		await microtask();
		host.shadowRoot!.append(document.createElement('u'));
		await microtask();
	});
	expect(heard).toEqual([
		{
			type: 'ogygia:handoff',
			host: '0',
			root: host.shadowRoot,
			composed: true,
			bubbles: true,
			server: false,
			painted: false
		}
	]);
	expect(host.shadowRoot!.innerHTML).toBe('<i class="own">own</i><slot></slot><u></u>');
});

test('ogygia:handoff is never heard for an adopt host, nor before a replace host’s component writes', async () => {
	await page('<demo-kept> a </demo-kept><demo-waits> b </demo-waits>', (h) =>
		plan('demo-waits', ' og-handoff="replace"')(plan('demo-kept')(h))
	);
	const heard = await handoffs_during(async () => {
		restore(document);
		define_reusing('demo-kept');
		await microtask();
		await new Promise((r) => setTimeout(r));
	});
	expect(heard).toEqual([]);
});

test('ogygia:handoff for a hole answer the morph places: the copy hears it once, at its component’s first write', async () => {
	const fragment = await answer(
		'<demo-hole-told> hi </demo-hole-told>',
		plan('demo-hole-told', ' og-handoff="replace"')
	);
	const region = region_with_fallback();
	morph_children(region, Array.from(fragment.childNodes));
	restore_adopt();
	const host = region.querySelector('demo-hole-told')!;
	const heard = await handoffs_during(async () => {
		define_reusing('demo-hole-told');
		await microtask();
		restore_adopt();
		await microtask();
	});
	expect(heard.map((h) => [h.root, h.server])).toEqual([[host.shadowRoot, false]]);
});

test('ogygia:handoff for a replace host nested inside another shadow root: composed, so the document hears it once', async () => {
	const s = await transformMarkup(
		doc(
			'<div class="wrap"><template shadowrootmode="open"><demo-deep-told> deep </demo-deep-told></template></div>'
		),
		plan('demo-deep-told', ' og-handoff="replace"'),
		{ kind: 'document' }
	);
	document.head.insertAdjacentHTML('beforeend', SHEET);
	document.body.setHTMLUnsafe(
		s.html.slice(s.html.indexOf('<body>') + 6, s.html.lastIndexOf('</body>'))
	);
	expect(restore(document)).toBe(1);
	const deep = document.querySelector('.wrap')!.shadowRoot!.querySelector('demo-deep-told')!;
	const heard = await handoffs_during(async () => {
		define_reusing('demo-deep-told');
		await microtask();
		deep.shadowRoot!.append(document.createElement('u'));
		await microtask();
	});
	expect(heard.map((h) => [h.root, h.server, h.composed])).toEqual([
		[deep.shadowRoot, false, true]
	]);
	expect(deep.shadowRoot!.querySelector('b')).toBeNull();
});

type ReplaceWatch = { __og_replace?: { mo: MutationObserver } };

test('a handed-off root is not observed while another replace root still waits: its writes queue no records', async () => {
	await page('<demo-p1> a </demo-p1><demo-p2> b </demo-p2>', (h) =>
		plan('demo-p2', ' og-handoff="replace"')(plan('demo-p1', ' og-handoff="replace"')(h))
	);
	restore(document);
	define_painting('demo-p1');
	const one = document.querySelector('demo-p1') as Painting;
	one.paint();
	await microtask();
	expect(one.shadowRoot!.querySelector('b')).toBeNull();
	const two = document.querySelector('demo-p2')!;
	expect(two.shadowRoot!.querySelector('b')).not.toBeNull();
	for (let i = 0; i < 50; i++) one.shadowRoot!.append(document.createElement('span'));
	expect((window as ReplaceWatch).__og_replace!.mo.takeRecords()).toEqual([]);
	define_painting('demo-p2');
	(two as Painting).paint();
	await microtask();
	expect(two.shadowRoot!.querySelector('b')).toBeNull();
});

test('a replace host that never upgraded, out of the page for a while and put back, still hands off when it upgrades', async () => {
	await page('<demo-away> a </demo-away>', plan('demo-away', ' og-handoff="replace"'));
	restore(document);
	const host = document.querySelector('demo-away')!;
	const region = host.parentElement!;
	host.remove();
	restore_adopt();
	region.append(host);
	restore_adopt();
	define_reusing('demo-away');
	await microtask();
	expect(host.shadowRoot!.innerHTML).toBe('<i class="own">own</i><slot></slot>');
});

test('ogygia:handoff: a host that handed off before the morph copies it never hands off again, and its copy’s next writes stay', async () => {
	const fragment = await answer(
		'<demo-early-told> hi </demo-early-told>',
		plan('demo-early-told', ' og-handoff="replace"')
	);
	document.adoptNode(fragment);
	define_painting('demo-early-told');
	customElements.upgrade(fragment);
	const original = fragment.querySelector('demo-early-told') as Painting;
	original.paint();
	await microtask();
	expect(original.shadowRoot!.innerHTML).toBe('<i>own</i>');
	const region = region_with_fallback();
	const heard = await handoffs_during(async () => {
		morph_children(region, Array.from(fragment.childNodes));
		restore_adopt();
		const copy = region.querySelector('demo-early-told') as Painting;
		expect(copy).not.toBe(original);
		copy.paint();
		await microtask();
		expect(copy.shadowRoot!.innerHTML).toBe('<i>own</i><i>own</i>');
	});
	expect(heard).toEqual([]);
});

test('a handoff listener that writes into another replace root during the re-observe step still hands it off', async () => {
	const tags = ['demo-reob-1', 'demo-reob-2', 'demo-reob-3', 'demo-reob-4'];
	let render = (h: string) => h;
	for (const t of tags) {
		const prev = render;
		render = (h: string) => plan(t, ' og-handoff="replace"')(prev(h));
	}
	const s = await transformMarkup(doc(tags.map((t) => `<${t}> x </${t}>`).join('')), render, {
		kind: 'document'
	});
	document.head.insertAdjacentHTML('beforeend', SHEET);
	document.body.innerHTML = s.html.slice(
		s.html.indexOf('<body>') + 6,
		s.html.lastIndexOf('</body>')
	);
	restore(document);
	for (const t of tags) define_painting(t);
	const els = tags.map((t) => document.querySelector(t) as Painting);
	const paint_next = (e: Event) => {
		const i = els.indexOf(e.target as Painting);
		if (i >= 0 && i + 1 < els.length) els[i + 1].paint();
	};
	document.addEventListener('ogygia:handoff', paint_next);
	try {
		els[0].paint();
		for (let i = 0; i < 10; i++) await microtask();
		await new Promise((r) => setTimeout(r, 0));
		expect(els.map((e) => e.shadowRoot!.querySelector('b') === null)).toEqual([
			true,
			true,
			true,
			true
		]);
	} finally {
		document.removeEventListener('ogygia:handoff', paint_next);
	}
});

test('the dev reporter’s wrapped restorer hands a later chunk’s host count on to the restorer', () => {
	const g = window as {
		__og_restore?: (root: ParentNode, lite?: number, count?: number) => number;
	};
	const before = g.__og_restore;
	const run = vi.fn(() => 0);
	g.__og_restore = run;
	try {
		report_restores();
		g.__og_restore!(document, 1, 3);
		expect(run).toHaveBeenCalledWith(document, 1, 3);
	} finally {
		g.__og_restore = before;
	}
});

test.runIf(server.browser === 'chromium')(
	'the page’s watch holds replace roots weakly: ones that left the page before their handoff are collected and do not pile up in it',
	async () => {
		const tags = Array.from({ length: 20 }, (_, i) => `demo-gc-${i}`);
		let render = (h: string) => h;
		for (const t of tags) {
			const prev = render;
			render = (h: string) => plan(t, ' og-handoff="replace"')(prev(h));
		}
		const s = await transformMarkup(doc(tags.map((t) => `<${t}> x </${t}>`).join('')), render, {
			kind: 'document'
		});
		const body = s.html.slice(s.html.indexOf('<body>') + 6, s.html.lastIndexOf('</body>'));
		document.head.insertAdjacentHTML('beforeend', SHEET);
		const watch = () => (window as { __og_replace?: { live: WeakRef<Node>[] } }).__og_replace!;
		for (let round = 0; round < 5; round++) {
			document.body.innerHTML = body;
			restore(document);
			document.body.innerHTML = '';
			await new Promise((r) => setTimeout(r, 0));
			await cdp().send('HeapProfiler.collectGarbage');
			await new Promise((r) => setTimeout(r, 0));
		}
		expect(watch().live.filter((ref) => ref.deref())).toEqual([]);
		expect(watch().live.length).toBeLessThanOrEqual(2 * tags.length + 8);
	}
);
