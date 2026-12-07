import { expect, test } from 'vitest';
import { Scrolled } from '../../src/runtime/scrolled.ts';

function box(): HTMLElement {
	const el = document.createElement('div');
	el.style.cssText = 'height:20px;overflow:auto';
	el.innerHTML = '<div style="height:200px"></div>';
	document.body.append(el);
	return el;
}

function scroll(el: HTMLElement): Promise<unknown> {
	const landed = new Promise((done) => el.addEventListener('scroll', done, { once: true }));
	el.scrollTop += 10;
	return landed;
}

test('a scrolled element a script removed is not kept once another element scrolls', async () => {
	const note = new Scrolled();
	note.watch(document);
	const gone = box();
	await scroll(gone);
	expect([...note.list]).toEqual([gone]);
	gone.remove();
	const kept = box();
	await scroll(kept);
	expect([...note.list]).toEqual([kept]);
	kept.remove();
});

test('an element that scrolls again is noted once', async () => {
	const note = new Scrolled();
	note.watch(document);
	const el = box();
	await scroll(el);
	await scroll(el);
	expect([...note.list]).toEqual([el]);
	el.remove();
});
