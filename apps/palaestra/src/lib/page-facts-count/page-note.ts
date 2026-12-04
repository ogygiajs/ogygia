import { page } from '$app/state';

/** A live value a page hands a hole (the page-facts count lab): its method reads the page's own
 *  key, in code the hole's tree does not import. */
export class PageNote {
	heavy(): string {
		return (page.data.heavy as string | undefined) ?? 'no page data';
	}

	static wire = import.meta.og.wire({
		id: 'page-facts-count-note',
		encode: () => ({}),
		decode: () => new PageNote()
	});
}
