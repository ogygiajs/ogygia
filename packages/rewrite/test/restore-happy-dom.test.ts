// The restorer in a DOM that is not a browser's: happy-dom, as the bench and a server-side test
// harness run it, with no `customElements` global.
import { afterEach, beforeEach, expect, test } from 'vitest';
import { Window } from 'happy-dom';
import { restoreLog } from '@ogygia/core/plugin/client';
import client from '../src/client.ts';
import { restore, restore_adopt } from '../src/restore.ts';

const KEYS = ['window', 'document', 'CustomEvent', 'MutationObserver', 'CSSStyleSheet', 'CSS'];
const g = globalThis as Record<string, unknown>;
let win: Window;

beforeEach(() => {
	win = new Window({ url: 'http://x/' });
	for (const k of KEYS)
		g[k] = k === 'window' ? win : (win as unknown as Record<string, unknown>)[k];
});
afterEach(async () => {
	for (const k of KEYS) delete g[k];
	await win.happyDOM.close();
});

const HOST = '<demo-card og-h="0" og-shadow="k"><slot><i og-c="0.0">a</i></slot></demo-card>';

test('a live restore runs in a DOM with no customElements global', () => {
	expect('customElements' in globalThis).toBe(false);
	win.document.body.innerHTML = HOST;
	const doc = win.document as unknown as Document;
	expect(restore(doc)).toBe(1);
	const host = doc.querySelector('demo-card')!;
	expect(host.shadowRoot).not.toBeNull();
	expect(host.innerHTML).toBe('<i>a</i>');
});

test('a restore runs, and its roots wait, in a browser with no Object.hasOwn (Safari before 15.4)', () => {
	const has_own = Object.hasOwn;
	Reflect.deleteProperty(Object, 'hasOwn');
	try {
		const incoming = win.document.implementation.createHTMLDocument();
		incoming.body.innerHTML = HOST;
		expect(restore(incoming as unknown as Document)).toBe(1);
		expect((win as unknown as { __og_waiting: unknown[] }).__og_waiting.length).toBe(1);
	} finally {
		Object.hasOwn = has_own;
	}
});

const DATA = [
	'__og_sheets',
	'__og_class_watch',
	'__og_rendered',
	'__og_waiting',
	'__og_inert',
	'__og_restore_log',
	'__og_mark',
	'__og_replace'
];

test('a page element named after each of the restorer’s data globals, which happy-dom makes an own property of the window, leaves the restore of the page and of an answer working', () => {
	const doc = win.document as unknown as Document;
	doc.head.innerHTML = '<meta name="ogygia-csr" content="true">';
	doc.body.innerHTML = `${HOST}${DATA.map((n) => `<div id="${n}"></div>`).join('')}`;
	const w = win as unknown as Record<string, unknown>;
	for (const n of DATA) expect(Object.prototype.hasOwnProperty.call(w, n)).toBe(true);
	expect(restore(doc)).toBe(1);
	expect(doc.querySelector('demo-card')!.innerHTML).toBe('<i>a</i>');
	const t = doc.createElement('template');
	t.innerHTML = HOST.replaceAll('"0', '"1');
	expect(restore(t.content)).toBe(1);
	doc.body.append(t.content);
	restore_adopt();
	expect(doc.querySelectorAll('demo-card')[1].shadowRoot).not.toBeNull();
	expect(Array.isArray(w.__og_waiting)).toBe(true);
	expect(w.__og_waiting).toEqual([]);
});

test('a list of waiting roots the window only inherits is not the restorer’s: an incoming page’s root waits in a list of the window’s own', () => {
	const proto = Object.getPrototypeOf(win) as Record<string, unknown>;
	const inherited: unknown[] = [];
	proto.__og_waiting = inherited;
	try {
		const incoming = win.document.implementation.createHTMLDocument();
		incoming.body.innerHTML = HOST;
		expect(restore(incoming as unknown as Document)).toBe(1);
		const w = win as unknown as Record<string, unknown>;
		expect(inherited).toEqual([]);
		expect(Object.prototype.hasOwnProperty.call(w, '__og_waiting')).toBe(true);
		expect((w.__og_waiting as unknown[]).length).toBe(1);
	} finally {
		delete proto.__og_waiting;
	}
});

test('an answer parsed while happy-dom holds a page element named __og_restore_ready (no restorer on the page) waits for nothing and throws nothing; the restorer’s log is empty', () => {
	win.document.body.innerHTML =
		'<div id="__og_restore_ready"></div><div id="__og_restore_log"></div>';
	const w = win as unknown as Record<string, unknown>;
	for (const n of ['__og_restore_ready', '__og_restore_log']) g[n] = w[n];
	try {
		const fragment = win.document.createDocumentFragment() as unknown as DocumentFragment;
		expect(client.hooks!.answerParsed!({ fragment })).toBeUndefined();
		expect(restoreLog()).toEqual([]);
	} finally {
		delete g.__og_restore_ready;
		delete g.__og_restore_log;
	}
});
