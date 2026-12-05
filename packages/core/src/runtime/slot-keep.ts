import { OG_SLOT, SLOT_HTML } from '../wire-markup.ts';
import { is_declared_foreign, is_region_owned } from './ownership.ts';
import { parse_region_html, vouch_page_html } from './html-sink.ts';

type Slotted = Element & { [SLOT_HTML]?: string };

/** The markup a slot's host re-creates it from, if it kept one. */
export const kept_slot = (slot: Element): string | undefined => (slot as Slotted)[SLOT_HTML];

/** Each `<ogygia-slot>` under `root` that has kept nothing keeps its markup as the server sent it:
 *  called when the server's markup enters the page, before any island in it wakes. That is `copy`'s
 *  slot of the same id when `root` was placed from a fetched answer (a script may have changed the
 *  live slot before `root` connected), else the slot as it stands now. */
export function keep_slots(root: ParentNode, copy?: string | null): void {
	const slots = root.querySelectorAll('ogygia-slot');
	if (slots.length === 0) return;
	const by_id =
		copy != null && copy.includes('<ogygia-slot')
			? answer_slots(parse_region_html(vouch_page_html(copy)))
			: null;
	for (const slot of slots)
		(slot as Slotted)[SLOT_HTML] ??= by_id?.get(slot.getAttribute(OG_SLOT) ?? '') ?? slot.outerHTML;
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

/** Each slot the placing reached in `region` keeps the answer's markup for it: a morph may have kept
 *  the page's old slot elements, so it goes by id, not by node. A slot inside an element the morph
 *  never enters (an island already awake, a kept or foreign element) still shows the page it had,
 *  so it keeps what it kept. */
export function give_answer_slots(region: ParentNode, by_id: ReadonlyMap<string, string>): void {
	if (by_id.size === 0) return;
	for (const slot of region.querySelectorAll('ogygia-slot')) {
		const html = by_id.get(slot.getAttribute(OG_SLOT) ?? '');
		if (html !== undefined && reached(slot, region)) (slot as Slotted)[SLOT_HTML] = html;
	}
}

function reached(slot: Element, region: ParentNode): boolean {
	for (let el = slot.parentElement; el !== null && el !== region; el = el.parentElement)
		if (is_declared_foreign(el) || is_region_owned(el)) return false;
	return true;
}
