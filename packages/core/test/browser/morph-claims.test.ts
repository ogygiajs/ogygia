// The morph's rules that need a real DOM (a live attribute list, shadow roots) and no other test
// held (#512).
import { afterEach, expect, test } from 'vitest';
import { morph_children } from '../../src/runtime/morph.ts';
import type { PendingShadow } from '../../src/page-globals.ts';

type Restorer = {
	__og_restore?: unknown;
	__og_waiting?: PendingShadow[];
};
const w = globalThis as Restorer;

afterEach(() => {
	delete w.__og_restore;
	delete w.__og_waiting;
	document.body.replaceChildren();
});

test('removes every attribute the new render dropped, side by side ones too', () => {
	const parent = document.createElement('div');
	parent.innerHTML = '<p a="1" b="2" c="3" d="4"></p>';
	const next = document.createElement('p');
	next.setAttribute('d', '4');
	morph_children(parent, [next]);
	const p = parent.firstElementChild!;
	expect(p.getAttributeNames()).toEqual(['d']);
});

test('a copy of a restored host keeps its open shadow root, its children and its adopted sheets', () => {
	w.__og_restore = () => {};
	const host = document.createElement('x-card');
	const root = host.attachShadow({ mode: 'open' });
	root.innerHTML = '<b>inside</b>';
	const sheet = new CSSStyleSheet();
	root.adoptedStyleSheets = [sheet];
	const parent = document.createElement('div');
	morph_children(parent, [host]);
	const copy = parent.firstElementChild!;
	expect(copy).not.toBe(host);
	expect(copy.shadowRoot?.innerHTML).toBe('<b>inside</b>');
	expect(copy.shadowRoot?.adoptedStyleSheets.length).toBe(1);
	expect(copy.shadowRoot?.adoptedStyleSheets[0]).toBe(sheet);
});

test('a copied shadow root still waiting for its host to go in takes the restorer’s record and its place in the queue; the original keeps neither', () => {
	w.__og_restore = () => {};
	const host = document.createElement('x-card');
	const root = host.attachShadow({ mode: 'open' }) as PendingShadow;
	root.innerHTML = '<b>server</b><i>also</i>';
	const [b, i] = Array.from(root.childNodes);
	const before = document.createElement('x-before').attachShadow({ mode: 'open' });
	const sheet = new CSSStyleSheet();
	root.__og_pending = { sheets: [sheet], replace: [b, i], key: '3' };
	w.__og_waiting = [before, root];
	const parent = document.createElement('div');
	morph_children(parent, [host]);
	const copy = parent.firstElementChild!.shadowRoot! as PendingShadow;
	expect(w.__og_waiting).toEqual([before, copy]);
	expect(w.__og_waiting[1]).toBe(copy);
	expect(root.__og_pending).toBeUndefined();
	expect(copy.__og_pending).toEqual({
		sheets: [sheet],
		replace: [copy.childNodes[0], copy.childNodes[1]],
		key: '3'
	});
	expect(copy.__og_pending!.replace![0]).toBe(copy.firstChild);
});

test('a copied root’s replace list names only the server nodes still directly in the root, by their copies', () => {
	w.__og_restore = () => {};
	const host = document.createElement('x-card');
	const root = host.attachShadow({ mode: 'open' }) as PendingShadow;
	root.innerHTML = '<b>server</b><i>moved</i><s>server</s>';
	const [b, i, s] = Array.from(root.childNodes);
	root.__og_pending = { sheets: [], replace: [b, i, s], key: '0' };
	const wrap = document.createElement('div');
	root.replaceChild(wrap, i);
	wrap.append(i);
	root.prepend(document.createElement('u'));
	const parent = document.createElement('div');
	morph_children(parent, [host]);
	const copy = parent.firstElementChild!.shadowRoot! as PendingShadow;
	expect(copy.innerHTML).toBe('<u></u><b>server</b><div><i>moved</i></div><s>server</s>');
	const replace = copy.__og_pending!.replace!;
	expect(replace).toHaveLength(2);
	expect(replace[0]).toBe(copy.childNodes[1]);
	expect(replace[1]).toBe(copy.childNodes[3]);
});
