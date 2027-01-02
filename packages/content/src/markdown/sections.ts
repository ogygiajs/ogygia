import type { TextSection } from 'mdsvex/compile';
import type { Heading } from '../index.ts';
import { slugify } from './slug.ts';

const WS_G = /\s+/g;

/** One search chunk of a page: the lead (`heading: null`), or a collected heading and its text. */
export type PageSection = { heading: Heading | null; text: string };

export function is_heading(value: unknown): value is Heading {
	return (
		typeof value === 'object' &&
		value !== null &&
		'depth' in value &&
		(value.depth === 2 || value.depth === 3 || value.depth === 4) &&
		'id' in value &&
		typeof value.id === 'string' &&
		'text' in value &&
		typeof value.text === 'string'
	);
}

export function is_page_section(value: unknown): value is PageSection {
	return (
		typeof value === 'object' &&
		value !== null &&
		'heading' in value &&
		(value.heading === null || is_heading(value.heading)) &&
		'text' in value &&
		typeof value.text === 'string'
	);
}

/** How to load the sections a compiled page's parse read, by the page module's `source`
 *  function. */
export const compiled_sections: WeakMap<
	() => Promise<string>,
	() => Promise<readonly PageSection[]>
> = new WeakMap();

class Positions {
	#at = new Map<string, number[]>();
	#cursor = new Map<string, number>();

	add(key: string, i: number): void {
		const list = this.#at.get(key);
		if (list) list.push(i);
		else this.#at.set(key, [i]);
	}

	first_from(key: string, from: number): number {
		const list = this.#at.get(key);
		if (!list) return Infinity;
		let c = this.#cursor.get(key) ?? 0;
		while (c < list.length && list[c]! < from) c++;
		this.#cursor.set(key, c);
		return list[c] ?? Infinity;
	}
}

const flat = (text: string): string => text.replace(WS_G, ' ').trim();
const joined = (a: string, b: string): string => (a && b ? `${a} ${b}` : a || b);

/**
 * Fold a page's plain-text sections into one chunk per collected heading: a section whose heading
 * is not collected joins the chunk before it, and a collected heading no section shows keeps an
 * empty chunk, so the anchors after it stay in place. A section pairs with the next collected
 * heading of its depth that has its id or the slug of its text. A pairing by text alone that would
 * pass over a collected heading the next section pairs with is a twin further down: the section
 * joins the chunk before it instead.
 *
 * @heisenbench linear in sections
 */
export function fold_sections(
	sections: readonly TextSection[],
	headings: readonly Heading[]
): PageSection[] {
	const by_id = new Positions();
	const by_text = new Positions();
	headings.forEach((h, i) => {
		by_id.add(`${h.depth} ${h.id}`, i);
		by_text.add(`${h.depth} ${slugify(h.text)}`, i);
	});
	const id_at = (s: TextSection, from: number): number =>
		s.depth === 0 || s.id === undefined ? Infinity : by_id.first_from(`${s.depth} ${s.id}`, from);
	const text_at = (s: TextSection, from: number): number =>
		s.depth === 0 ? Infinity : by_text.first_from(`${s.depth} ${slugify(s.heading)}`, from);
	const chunks: PageSection[] = [{ heading: null, text: '' }];
	let current = chunks[0]!;
	let next = 0;
	sections.forEach((s, k) => {
		const by_own_id = id_at(s, next);
		let at = Math.min(by_own_id, text_at(s, next));
		const after = sections[k + 1];
		if (
			at > next &&
			at < by_own_id &&
			after &&
			Math.min(id_at(after, next), text_at(after, next)) < at
		)
			at = Infinity;
		if (at === Infinity) {
			current.text = joined(current.text, flat(s.depth === 0 ? s.text : `${s.heading} ${s.text}`));
			return;
		}
		for (; next < at; next++) chunks.push({ heading: headings[next]!, text: '' });
		current = { heading: headings[at]!, text: flat(s.text) };
		chunks.push(current);
		next = at + 1;
	});
	for (; next < headings.length; next++) chunks.push({ heading: headings[next]!, text: '' });
	return chunks.filter((c) => c.text || c.heading);
}
