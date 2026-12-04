/** Where an element lies on the page, in viewport pixels. */
export type Box = { top: number; bottom: number; left: number; right: number };

const DEPTH = 3;
const WIDTH = 16;

/** Where `el` draws, in viewport pixels: its own box, or, when it has none of its own (a region,
 *  which the server writes `display: contents`), the box around what its children draw, text
 *  included, read three levels and sixteen elements deep. Null when nothing in it draws. The one
 *  reader of where a region lies: the scroll hold, devtools and the profiler place regions by it.
 *  With `flow`, what is out of the page flow (fixed, absolute or sticky) is left out at every depth,
 *  so the box says where the flow is. */
export function drawn_box(el: Element, depth: number = DEPTH, flow: boolean = false): Box | null {
	if (flow && /^(fixed|absolute|sticky)$/.test(getComputedStyle(el).position)) return null;
	const own = el.getBoundingClientRect();
	const sized = own.width > 0 || own.height > 0;
	if ((own.width > 0 && own.height > 0) || depth === 0) return sized ? own : null;
	let box: Box | null = null;
	let range: Range | null = null;
	let n = 0;
	for (let c = el.firstChild; c && n < WIDTH; c = c.nextSibling) {
		let b: Box | null = null;
		if (c.nodeType === 1) {
			n++;
			b = drawn_box(c as Element, depth - 1, flow);
		} else if (c.nodeType === 3 && /\S/.test((c as Text).data)) {
			range ??= el.ownerDocument.createRange();
			range.selectNodeContents(c);
			const r = range.getBoundingClientRect();
			if (r.width > 0 || r.height > 0) b = r;
		}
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
	return box ?? (sized ? own : null);
}
