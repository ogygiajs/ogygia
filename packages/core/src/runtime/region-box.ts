/** Where an element lies on the page, in viewport pixels. */
export type Box = { top: number; bottom: number; left: number; right: number };

const DEPTH = 3;
const WIDTH = 16;

/** Where `el` lies on the page, in viewport pixels: its own box, or, when it has none of its own (a
 *  region, which the server writes `display: contents`), the box around its children's, read three
 *  levels and sixteen children deep, as the viewport watch reads it (./viewport.ts `decide`). Null
 *  when nothing in it draws. */
export function region_box(el: Element): Box | null {
	return box_of(el, DEPTH);
}

function box_of(el: Element, depth: number): Box | null {
	const r = el.getBoundingClientRect();
	const sized = r.width > 0 || r.height > 0;
	if ((r.width > 0 && r.height > 0) || depth === 0) return sized ? r : null;
	let box: Box | null = null;
	let n = 0;
	for (let c = el.firstElementChild; c && n < WIDTH; c = c.nextElementSibling, n++) {
		const b = box_of(c, depth - 1);
		if (!b) continue;
		box = box
			? {
					top: Math.min(box.top, b.top),
					bottom: Math.max(box.bottom, b.bottom),
					left: Math.min(box.left, b.left),
					right: Math.max(box.right, b.right)
				}
			: b;
	}
	return box ?? (sized ? r : null);
}
