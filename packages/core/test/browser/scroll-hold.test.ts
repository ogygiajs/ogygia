// A BACK OR FORWARD KEEPS ITS PAGE WHERE THE VISITOR LEFT IT UNTIL THE REGIONS ABOVE HAVE LAID OUT
// (#452). The scroll goes back right after the swap; a region above the saved position that wakes
// later gets its height then, and the browser's scroll anchoring moves the page by it. The hold puts
// it back for as long as such a region has not settled (woken and laid out), however long that
// takes on a slow runner, not for a fixed time. (The anchoring is the browser's own: WebKit has none,
// and there the page never moves.)
import { afterEach, expect, it, vi } from 'vitest';
import { lifeOf } from '@ogygia/machine';
import { scope } from '@ogygia/machine';
import { hold_scroll, SCROLL_HOLD_MS } from '../../src/runtime/router-nav.ts';
import { REACH } from '../../src/runtime/region-reach.ts';
import { init } from '../../src/runtime/lazy-link.ts';
import { link_boot } from '../../src/runtime/boot-link.ts';

init(link_boot());

const frame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

let root: HTMLElement | null = null;
afterEach(() => {
	root?.remove();
	root = null;
	scrollTo(0, 0);
});

/** A page with a region at the top, still asleep (no height), and a tall body below it. */
function page(): HTMLElement {
	root = document.createElement('div');
	root.innerHTML = `<ogygia-region entry="/never-loaded.js" wake="load"><div data-top style="height: 0; overflow: hidden">top</div></ogygia-region><div style="height: 6000px"></div>`;
	document.body.prepend(root);
	return root.querySelector('ogygia-region')!;
}

/** The region wakes: it lays out 109 px (the browser's anchoring scrolls by it), and says so. */
function wake(region: HTMLElement): void {
	(region.firstElementChild as HTMLElement).style.height = '109px';
	region.setAttribute('data-hydrated', '');
	region.dispatchEvent(new CustomEvent('ogygia:hydrated', { bubbles: true }));
}

it('a region above that wakes after the old 1.5 s window is still held for', async () => {
	const region = page();
	const visit = scope();
	hold_scroll({ x: 0, y: 1200 }, lifeOf(visit));
	expect(scrollY).toBeCloseTo(1200, 0);
	await wait(1700); // a slow runner: the region wakes late
	wake(region);
	await frame();
	await frame();
	expect(scrollY).toBeCloseTo(1200, 0);
	visit.close();
});

it('once the regions above have settled, the page is the visitor’s and the app’s again', async () => {
	const region = page();
	const visit = scope();
	hold_scroll({ x: 0, y: 1200 }, lifeOf(visit));
	wake(region);
	await frame();
	await frame();
	expect(scrollY).toBeCloseTo(1200, 0);
	scrollTo(0, 500); // the app's own scroll, after the page settled
	await frame();
	await frame();
	expect(scrollY).toBeCloseTo(500, 0);
	visit.close();
});

it('with no region above to wait for, the hold ends a frame after the put-back and the browser anchors again', async () => {
	root = document.createElement('div');
	root.innerHTML = `<div style="height: 6000px"></div>`;
	document.body.prepend(root);
	const visit = scope();
	hold_scroll({ x: 0, y: 1200 }, lifeOf(visit));
	expect(document.documentElement.style.overflowAnchor).toBe('none');
	await frame();
	await frame();
	expect(document.documentElement.style.overflowAnchor).toBe('');
	visit.close();
});

it('a region above that never wakes (its code failed) holds the page for SCROLL_HOLD_MS at most', async () => {
	page();
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
	const visit = scope();
	try {
		hold_scroll({ x: 0, y: 1200 }, lifeOf(visit));
		vi.advanceTimersByTime(SCROLL_HOLD_MS - 1);
		expect(document.documentElement.style.overflowAnchor).toBe('none');
		vi.advanceTimersByTime(1);
		expect(document.documentElement.style.overflowAnchor).toBe('');
	} finally {
		vi.useRealTimers();
		visit.close();
	}
});

it('a page still too short to reach the saved position is put there once it grows', async () => {
	const region = page();
	const filler = root!.lastElementChild as HTMLElement;
	filler.style.height = '100px';
	const visit = scope();
	hold_scroll({ x: 0, y: 1200 }, lifeOf(visit));
	expect(scrollY).toBeLessThan(1200);
	filler.style.height = '6000px'; // the rest of the page lays out
	await frame();
	await frame();
	expect(scrollY).toBeCloseTo(1200, 0);
	wake(region);
	visit.close();
});

/** A region that takes no box of its own (`display: contents`, as the server writes every region),
 *  placed by what it renders: `top` px of page above it, a child `child` px tall. */
function box_less(wake: string, top: number, child: number): HTMLElement {
	root = document.createElement('div');
	root.innerHTML = `<div style="height: ${top}px"></div><ogygia-region entry="/never-loaded.js" wake="${wake}" style="display:contents"><div style="height: ${child}px; overflow: hidden">r</div></ogygia-region><div style="height: 6000px"></div>`;
	document.body.prepend(root);
	return root.querySelector('ogygia-region')!;
}

it('a region with no box of its own above the saved position is held for, placed by what it renders (#2208)', async () => {
	const region = box_less('load', 0, 0);
	const visit = scope();
	hold_scroll({ x: 0, y: 1200 }, lifeOf(visit));
	await frame();
	await frame();
	expect(document.documentElement.style.overflowAnchor).toBe('none');
	wake(region);
	await frame();
	await frame();
	expect(scrollY).toBeCloseTo(1200, 0);
	expect(document.documentElement.style.overflowAnchor).toBe('');
	visit.close();
});

it('a visible region with no box of its own that reaches over the saved position is held for (#2208)', async () => {
	box_less('visible', 0, 2000);
	const visit = scope();
	hold_scroll({ x: 0, y: 1200 }, lifeOf(visit));
	await frame();
	await frame();
	expect(document.documentElement.style.overflowAnchor).toBe('none');
	visit.close();
});

it('a region with no box of its own far below the saved position is not held for (#2208)', async () => {
	box_less('load', 4000, 0);
	const visit = scope();
	hold_scroll({ x: 0, y: 1200 }, lifeOf(visit));
	await frame();
	await frame();
	expect(document.documentElement.style.overflowAnchor).toBe('');
	visit.close();
});

it('a region that draws nothing yet is held for when it wakes on load, and not when it waits to be seen, since it cannot be seen (#2208)', async () => {
	for (const [wake, held] of [
		['load', 'none'],
		['visible', '']
	] as const) {
		root = document.createElement('div');
		root.innerHTML = `<ogygia-region entry="/never-loaded.js" wake="${wake}" style="display:contents"></ogygia-region><div style="height: 6000px"></div>`;
		document.body.prepend(root);
		const visit = scope();
		hold_scroll({ x: 0, y: 1200 }, lifeOf(visit));
		await frame();
		await frame();
		expect(document.documentElement.style.overflowAnchor, wake).toBe(held);
		visit.close();
		root.remove();
	}
});

it('a region that draws nothing yet far below the saved position is not held for: it sits where the page after it starts (#2470 review 1)', async () => {
	root = document.createElement('div');
	root.innerHTML = `<div style="height: 4000px"></div><ogygia-region entry="/never-loaded.js" wake="load" style="display:contents"></ogygia-region><div style="height: 6000px"></div>`;
	document.body.prepend(root);
	const visit = scope();
	hold_scroll({ x: 0, y: 1200 }, lifeOf(visit));
	await frame();
	await frame();
	expect(document.documentElement.style.overflowAnchor).toBe('');
	visit.close();
});

it('a region that draws nothing yet far below the saved position is not held for when the element after it is fixed or absolute, since that element sits apart from the page flow (#2470 review 2)', async () => {
	for (const position of ['fixed', 'absolute']) {
		root = document.createElement('div');
		root.innerHTML = `<div style="height: 4000px"></div><ogygia-region entry="/never-loaded.js" wake="load" style="display:contents"></ogygia-region><div style="position: ${position}; top: 0; left: 0; height: 40px">toast</div><div style="height: 6000px"></div>`;
		document.body.prepend(root);
		const visit = scope();
		hold_scroll({ x: 0, y: 1200 }, lifeOf(visit));
		await frame();
		await frame();
		expect(document.documentElement.style.overflowAnchor, position).toBe('');
		visit.close();
		root.remove();
	}
});

for (const [name, after] of [
	[
		'holds only a fixed drawer, hidden above the screen',
		'<div style="height: 0"><div style="position: fixed; top: -200px; left: 0; height: 40px">drawer</div></div>'
	],
	[
		'is a bar stuck above the screen',
		'<div style="position: sticky; bottom: 100vh; height: 40px">bar</div>'
	]
])
	it(`a region that draws nothing yet far below the saved position is not held for when what follows it ${name}, since that is not where the page flow is (#2470 review 3)`, async () => {
		root = document.createElement('div');
		root.innerHTML = `<div style="height: 4000px"></div><ogygia-region entry="/never-loaded.js" wake="load" style="display:contents"></ogygia-region>${after}<div style="height: 6000px"></div>`;
		document.body.prepend(root);
		const visit = scope();
		hold_scroll({ x: 0, y: 1200 }, lifeOf(visit));
		await frame();
		await frame();
		expect(document.documentElement.style.overflowAnchor).toBe('');
		visit.close();
	});

it('a region that draws nothing yet, followed by more siblings that draw nothing than a walk reads, is placed by the box that holds it, so it is held for, not missed (#2470 review 6)', async () => {
	root = document.createElement('div');
	root.innerHTML = `<div style="height: 4000px"></div><section><b style="display: block; height: 500px"></b><ogygia-region entry="/never-loaded.js" wake="load" style="display:contents"></ogygia-region>${'<i></i>'.repeat(REACH.budget + 1)}<div style="height: 6000px"></div></section>`;
	document.body.prepend(root);
	const visit = scope();
	hold_scroll({ x: 0, y: 4200 }, lifeOf(visit));
	await frame();
	await frame();
	expect(document.documentElement.style.overflowAnchor).toBe('none');
	visit.close();
});
