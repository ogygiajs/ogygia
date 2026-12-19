import { afterEach, expect, test } from 'vitest';
import { morph_children } from '../../src/runtime/morph.ts';
import { KEYED_FUZZ_SEEDS, keyed_fuzz_case } from '../_morph-keyed-fuzz.ts';

let ul: HTMLUListElement | null = null;
let holder: HTMLElement | null = null;
afterEach(() => {
	ul?.remove();
	ul = null;
	holder?.remove();
	holder = null;
});

function list(keys: string[]): HTMLUListElement {
	const out = document.createElement('ul');
	for (const k of keys) {
		const li = document.createElement('li');
		li.setAttribute('data-key', k);
		const input = document.createElement('input');
		input.id = `in-${k}`;
		li.append(input);
		out.append(li);
	}
	return out;
}

type Moving = { moved: string[] };

function mount(keys: string[]): HTMLUListElement & Moving {
	const el = list(keys) as HTMLUListElement & Moving;
	document.body.append(el);
	ul = el;
	el.moved = [];
	const count = (n: Node) => {
		if (n.parentNode === el) el.moved.push((n as Element).getAttribute('data-key') ?? '?');
	};
	const insert = el.insertBefore.bind(el);
	el.insertBefore = (<T extends Node>(n: T, r: Node | null): T => {
		count(n);
		return insert(n, r);
	}) as typeof el.insertBefore;
	const move = (el as unknown as { moveBefore?: (n: Node, r: Node | null) => void }).moveBefore;
	if (typeof move === 'function') {
		(el as unknown as { moveBefore: (n: Node, r: Node | null) => void }).moveBefore = (n, r) => {
			count(n);
			move.call(el, n, r);
		};
	}
	return el;
}

function focus(el: Element, key: string): HTMLInputElement {
	const input = el.querySelector<HTMLInputElement>(`#in-${key}`)!;
	input.focus();
	expect(document.activeElement).toBe(input);
	return input;
}

function morph_to(el: Element, keys: string[]): string[] {
	morph_children(el, Array.from(list(keys).childNodes));
	return [...el.children].map((c) => c.getAttribute('data-key')!);
}

const has_move_before =
	typeof (Element.prototype as { moveBefore?: unknown }).moveBefore === 'function';

test('rotating a keyed list moves only the one item that moved, so the focused item keeps focus', () => {
	const el = mount(['a', 'b', 'c', 'd']);
	const input = focus(el, 'b');
	expect(morph_to(el, ['b', 'c', 'd', 'a'])).toEqual(['b', 'c', 'd', 'a']);
	expect({ moved: el.moved, focus_kept: document.activeElement === input }).toEqual({
		moved: ['a'],
		focus_kept: true
	});
});

test('rotating a keyed list the other way moves only the last item to the front', () => {
	const el = mount(['a', 'b', 'c', 'd']);
	const input = focus(el, 'c');
	expect(morph_to(el, ['d', 'a', 'b', 'c'])).toEqual(['d', 'a', 'b', 'c']);
	expect({ moved: el.moved, focus_kept: document.activeElement === input }).toEqual({
		moved: ['d'],
		focus_kept: true
	});
});

test('reversing a keyed list moves every item but one, and the item that stays keeps focus', () => {
	const el = mount(['a', 'b', 'c', 'd', 'e']);
	const input = focus(el, 'a');
	expect(morph_to(el, ['e', 'd', 'c', 'b', 'a'])).toEqual(['e', 'd', 'c', 'b', 'a']);
	expect({ moves: el.moved.length, a_moved: el.moved.includes('a') }).toEqual({
		moves: 4,
		a_moved: false
	});
	expect(document.activeElement).toBe(input);
});

test('moving one item to the middle of a keyed list moves that item alone', () => {
	const el = mount(['a', 'b', 'c', 'd', 'e']);
	const input = focus(el, 'c');
	expect(morph_to(el, ['b', 'c', 'a', 'd', 'e'])).toEqual(['b', 'c', 'a', 'd', 'e']);
	expect({ moved: el.moved, focus_kept: document.activeElement === input }).toEqual({
		moved: ['a'],
		focus_kept: true
	});
});

test('a new item at the front of a keyed list moves no existing item', () => {
	const el = mount(['a', 'b', 'c']);
	const input = focus(el, 'b');
	expect(morph_to(el, ['x', 'a', 'b', 'c'])).toEqual(['x', 'a', 'b', 'c']);
	expect({ moved: el.moved, focus_kept: document.activeElement === input }).toEqual({
		moved: [],
		focus_kept: true
	});
});

test('removing the first item of a keyed list moves no other item', () => {
	const el = mount(['a', 'b', 'c', 'd']);
	const input = focus(el, 'c');
	expect(morph_to(el, ['b', 'c', 'd'])).toEqual(['b', 'c', 'd']);
	expect({ moved: el.moved, focus_kept: document.activeElement === input }).toEqual({
		moved: [],
		focus_kept: true
	});
});

test.skipIf(!has_move_before)(
	'where the browser can move a node without taking it out, a moved item keeps focus',
	() => {
		const el = mount(['a', 'b', 'c', 'd']);
		const input = focus(el, 'd');
		expect(morph_to(el, ['d', 'a', 'b', 'c'])).toEqual(['d', 'a', 'b', 'c']);
		expect({ moved: el.moved, focus_kept: document.activeElement === input }).toEqual({
			moved: ['d'],
			focus_kept: true
		});
	}
);

test('a keyed list outside the document reorders where moveBefore wants a connected parent', () => {
	const el = list(['a', 'b', 'c', 'd']);
	(el as unknown as { moveBefore: (n: Node, r: Node | null) => void }).moveBefore = function (
		this: Element,
		n,
		r
	) {
		if (!this.isConnected) throw new DOMException('not connected', 'HierarchyRequestError');
		this.insertBefore(n, r);
	};
	expect(morph_to(el, ['d', 'a', 'c', 'b'])).toEqual(['d', 'a', 'c', 'b']);
});

function morph_html(from: string, to: string): HTMLElement {
	const el = document.createElement('div');
	el.innerHTML = from;
	document.body.append(el);
	holder = el;
	const next = document.createElement('div');
	next.innerHTML = to;
	morph_children(el, Array.from(next.childNodes));
	return el;
}

function ids(el: Element): string[] {
	return [...el.children].map(
		(c) => `${c.localName}#${c.getAttribute('data-key') ?? c.getAttribute('id')}`
	);
}

test('two items with one key, both dropped but the next one, leave only the next one', () => {
	const el = morph_html(
		'<li data-key="a">1</li><li data-key="a">2</li><li data-key="b">3</li>',
		'<li data-key="b">3</li>'
	);
	expect(ids(el)).toEqual(['li#b']);
});

test('the earlier of two items with one key goes when the later one is kept', () => {
	const el = morph_html(
		'<li data-key="a">1</li><li data-key="b">2</li><li data-key="a">3</li>',
		'<li data-key="b">2</li><li data-key="a">3</li>'
	);
	expect(ids(el)).toEqual(['li#b', 'li#a']);
});

test('two elements with one id are not left behind when keyed items move in front of them', () => {
	const el = morph_html(
		'<span id="s">1</span><span id="s">2</span><li id="b">b</li><li id="c">c</li>',
		'<li id="c">c</li><li id="b">b</li><span id="s">2</span>'
	);
	expect(ids(el)).toEqual(['li#c', 'li#b', 'span#s']);
});

test('a list of keyed, key-less, text and comment children morphs to exactly the new list', () => {
	for (let seed = 1; seed <= KEYED_FUZZ_SEEDS; seed++) {
		const { from, to } = keyed_fuzz_case(seed);
		const el = morph_html(from, to);
		const expected = document.createElement('div');
		expected.innerHTML = to;
		expect(el.innerHTML, `seed ${seed}: ${from} -> ${to}`).toBe(expected.innerHTML);
		el.remove();
	}
});
