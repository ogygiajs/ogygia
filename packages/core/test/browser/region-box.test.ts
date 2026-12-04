// A region takes no box of its own (the server writes it `display: contents`): where it lies is read
// from what it renders, by the same walk the viewport watch uses to decide it is on screen.
import { afterEach, expect, it } from 'vitest';
import { region_box } from '../../src/runtime/region-box.ts';
import { on_screen, reset_viewport } from '../../src/runtime/viewport.ts';

let root: HTMLElement | null = null;
afterEach(() => {
	root?.remove();
	root = null;
	reset_viewport();
});

function region(inner: string): HTMLElement {
	root = document.createElement('div');
	root.innerHTML = `<div style="height: 100px"></div><ogygia-region style="display:contents">${inner}</ogygia-region>`;
	document.body.prepend(root);
	return root.querySelector('ogygia-region')!;
}

it('a box-less region lies where its children draw, around all of them', () => {
	const box = region_box(
		region('<div style="height: 40px"></div><p style="height: 60px; margin: 0"></p>')
	);
	expect(box?.top).toBeCloseTo(100, 0);
	expect(box?.bottom).toBeCloseTo(200, 0);
});

it('a box-less region inside a box-less child is read through it', () => {
	const box = region_box(
		region('<span style="display:contents"><div style="height: 30px"></div></span>')
	);
	expect(box?.top).toBeCloseTo(100, 0);
	expect(box?.bottom).toBeCloseTo(130, 0);
});

it('a region with nothing that draws has no box', () => {
	expect(region_box(region(''))).toBe(null);
	expect(region_box(region('<div style="display: none"></div>'))).toBe(null);
});

it('a region with a box of its own is read by it', () => {
	root = document.createElement('div');
	root.innerHTML = '<ogygia-region style="display:block; height: 70px"></ogygia-region>';
	document.body.prepend(root);
	const box = region_box(root.firstElementChild!);
	expect((box?.bottom ?? 0) - (box?.top ?? 0)).toBeCloseTo(70, 0);
});

it('the box agrees with the viewport watch: on screen, it crosses the screen; with no box, it is not on screen', () => {
	for (const inner of [
		'<div style="height: 40px"></div>',
		'<span style="display:contents"><div style="height: 30px"></div></span>',
		'',
		'<div style="height: 0; width: 0"></div>'
	]) {
		const el = region(`<div style="height: 9000px"></div>${inner}`);
		const box = region_box(el);
		expect(on_screen(el), inner).toBe(
			box !== null &&
				box.bottom > 0 &&
				box.top < innerHeight &&
				box.right > 0 &&
				box.left < innerWidth
		);
		root?.remove();
		const near = region(inner);
		const near_box = region_box(near);
		expect(on_screen(near), inner).toBe(near_box !== null);
		root?.remove();
	}
});
