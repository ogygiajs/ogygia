import { OG_SLOT, SLOT_HTML } from '../wire-markup.ts';

type Slotted = Element & { [SLOT_HTML]?: string };

/** The markup a slot's host re-creates it from, if it kept one. */
export const kept_slot = (slot: Element): string | undefined => (slot as Slotted)[SLOT_HTML];

/** Each `<ogygia-slot>` under `root` that has kept nothing keeps its markup as it stands now: called
 *  when the server's markup enters the page, before any island in it wakes. */
export function keep_slots(root: ParentNode): void {
	for (const slot of root.querySelectorAll('ogygia-slot'))
		(slot as Slotted)[SLOT_HTML] ??= slot.outerHTML;
}

/** Each slot's markup in an answer, by id, read before the answer is placed. */
export function answer_slots(answer: ParentNode): ReadonlyMap<string, string> {
	const by_id = new Map<string, string>();
	for (const slot of answer.querySelectorAll('ogygia-slot')) {
		const id = slot.getAttribute(OG_SLOT);
		if (id !== null && !by_id.has(id)) by_id.set(id, slot.outerHTML);
	}
	return by_id;
}

/** Each slot standing in `region` once an answer is placed keeps that answer's markup for it: a morph
 *  may have kept the page's old slot elements, so it goes by id, not by node. */
export function give_answer_slots(region: ParentNode, by_id: ReadonlyMap<string, string>): void {
	if (by_id.size === 0) return;
	for (const slot of region.querySelectorAll('ogygia-slot')) {
		const html = by_id.get(slot.getAttribute(OG_SLOT) ?? '');
		if (html !== undefined) (slot as Slotted)[SLOT_HTML] = html;
	}
}
