// What the restorer's work grows with, counted in happy-dom (bench/restore.bench.ts counts its
// steps): the replace roots' records are taken once per restored event, not once per root per event,
// and a later chunk's restore reads only what came since the last restore.
import { afterEach, beforeEach, expect, test } from 'vitest';
import { Window } from 'happy-dom';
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

const host = (k: number, handoff = '') =>
	`<p>filler ${k}</p><demo-card og-h="${k}" og-shadow="k"${handoff}><b>tree</b><i og-c="${k}.0">${k}</i></demo-card>`;

function count_takes(n: number): number {
	const doc = win.document as unknown as Document;
	doc.head.innerHTML = '<template data-og-head="k"><style>b{color:red}</style></template>';
	let html = '';
	for (let k = 0; k < n; k++) html += host(k, ' og-handoff="replace"');
	doc.body.innerHTML = html;
	const proto = (win as unknown as { MutationObserver: typeof MutationObserver }).MutationObserver
		.prototype;
	const take = Reflect.get(proto, 'takeRecords') as (this: MutationObserver) => MutationRecord[];
	let takes = 0;
	proto.takeRecords = function (this: MutationObserver) {
		takes++;
		return take.call(this);
	};
	try {
		expect(restore(doc)).toBe(n);
	} finally {
		proto.takeRecords = take;
	}
	return takes;
}

test('a page of og-handoff="replace" hosts takes its roots’ records a number of times linear in the hosts, not their square (#2265)', () => {
	const small = count_takes(40);
	const big = count_takes(80);
	expect(big).toBeLessThanOrEqual(2 * small + 2);
});

test('a page with no og-handoff="replace" host makes no observer of replace roots', () => {
	const doc = win.document as unknown as Document;
	doc.head.innerHTML = '<template data-og-head="k"><style>b{color:red}</style></template>';
	doc.body.innerHTML = host(0) + host(1);
	expect(restore(doc)).toBe(2);
	restore_adopt();
	expect((win as unknown as { __og_replace?: unknown }).__og_replace).toBeUndefined();
});

test('a replace host that never upgrades, then leaves the page, is not held by the page’s watch of replace roots', () => {
	const doc = win.document as unknown as Document;
	doc.head.innerHTML = '<template data-og-head="k"><style>b{color:red}</style></template>';
	doc.body.innerHTML = host(0, ' og-handoff="replace"') + host(1, ' og-handoff="replace"');
	expect(restore(doc)).toBe(2);
	const w = win as unknown as { __og_replace?: { roots: Map<Node, unknown> } };
	expect(w.__og_replace?.roots.size).toBe(2);
	doc.querySelector('demo-card')!.remove();
	restore_adopt();
	expect(w.__og_replace?.roots.size ?? 0).toBe(1);
});

test('a later chunk’s restore reads only what came since the last restore, never the whole document (#2266)', () => {
	const doc = win.document as unknown as Document;
	doc.head.innerHTML = '<template data-og-head="k"><style>b{color:red}</style></template>';
	const whole = (node: unknown) =>
		node === doc || node === doc.documentElement || node === doc.body;
	const reads: string[] = [];
	const spy = (on: object, name: string, arg = false) => {
		const self = on as Record<string, unknown>;
		const was = self[name] as (...a: unknown[]) => unknown;
		self[name] = function (this: unknown, ...a: unknown[]) {
			if (!arg || whole(a[0])) reads.push(name);
			return was.apply(this, a);
		};
		return () => delete self[name];
	};
	const undo = [doc, doc.documentElement, doc.body].flatMap((node) => [
		spy(node, 'querySelectorAll'),
		spy(node, 'querySelector'),
		...(node === doc ? [spy(doc, 'createTreeWalker', true)] : [])
	]);
	let restored = 0;
	const per: number[] = [];
	let running: Element | null = null;
	Object.defineProperty(doc, 'currentScript', { configurable: true, get: () => running });
	undo.push(() => Reflect.deleteProperty(doc, 'currentScript'));
	const SCRIPT = '<script og-restore></script>';
	try {
		doc.body.innerHTML = host(0) + SCRIPT;
		running = doc.body.lastElementChild;
		restored += restore(doc);
		for (let c = 1; c <= 6; c++) {
			const t = doc.createElement('template');
			t.innerHTML = host(2 * c - 1) + host(2 * c) + SCRIPT;
			doc.body.append(t.content);
			running = doc.body.lastElementChild;
			reads.length = 0;
			restored += restore(doc, 1);
			per.push(reads.length);
		}
	} finally {
		for (const u of undo) u();
	}
	expect(restored).toBe(13);
	for (const el of Array.from(doc.querySelectorAll('demo-card'))) {
		expect(el.shadowRoot!.innerHTML).toBe('<b>tree</b>');
		expect(el.hasAttribute('og-h')).toBe(false);
	}
	expect(per).toEqual([0, 0, 0, 0, 0, 0]);
});
