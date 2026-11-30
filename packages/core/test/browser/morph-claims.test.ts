// The morph's rules that need a real DOM (a live attribute list, shadow roots) and no other test
// held (#512).
import { afterEach, expect, test } from 'vitest';
import { morph_children } from '../../src/runtime/morph.ts';
import type { PageGlobals } from '../../src/page-globals.ts';

type Restorer = {
	__og_restore?: unknown;
	__og_carry?: PageGlobals['__og_carry'];
};
const w = globalThis as Restorer;

afterEach(() => {
	delete w.__og_restore;
	delete w.__og_carry;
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

test('a copied open root goes to the page’s carry hook first: the host it returns is the copy, in place, and its light children are still carried', () => {
	const host = document.createElement('x-card');
	host.attachShadow({ mode: 'open' }).innerHTML = '<b>server</b>';
	const inner = document.createElement('x-inner');
	inner.attachShadow({ mode: 'open' }).innerHTML = '<i>inner</i>';
	host.append(inner);
	const seen: [ShadowRoot, Element][] = [];
	w.__og_carry = (from, to, clone) => {
		seen.push([from, to]);
		if (from.host !== host) return null;
		const made = document.createElement('x-card');
		made.setAttribute('made', '');
		while (to.firstChild) made.append(to.firstChild);
		to.replaceWith(made);
		const root = made.attachShadow({ mode: 'open' });
		for (const c of Array.from(from.childNodes)) root.append(clone(c));
		return made;
	};
	const parent = document.createElement('div');
	morph_children(parent, [host]);
	const copy = parent.firstElementChild!;
	expect(copy.hasAttribute('made')).toBe(true);
	expect(copy.shadowRoot!.innerHTML).toBe('<b>server</b>');
	expect(seen.map(([from]) => from.host.localName)).toEqual(['x-card', 'x-inner']);
	expect(copy.firstElementChild!.shadowRoot!.innerHTML).toBe('<i>inner</i>');
	expect(copy.firstElementChild).not.toBe(inner);
});
