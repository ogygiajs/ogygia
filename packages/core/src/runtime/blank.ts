/**
 * Whether a region draws nothing the viewport watch could see: no element child and no text but
 * whitespace (comments do not count). One test, read by the watch that marks such a region
 * (./viewport.ts) and by the dev error that names it (`region_visible_empty`, ./core.ts). It stops
 * at the first element or the first text that shows.
 */
export function is_blank(el: Element): boolean {
	if (el.firstElementChild !== null) return false;
	for (let n = el.firstChild; n; n = n.nextSibling)
		if (n.nodeType === 3 && /\S/.test((n as Text).data)) return false;
	return true;
}
