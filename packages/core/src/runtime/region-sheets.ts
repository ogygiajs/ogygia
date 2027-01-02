import { registry } from '@ogygia/machine';
import type { Life, Run } from '@ogygia/machine';
import { ISLAND_SHEETS_EXPORT } from '../contract/island-sheets.ts';
import { connected_regions } from './connected.ts';
import { OG_FP, OGYGIA_REGION_CSS } from '../wire-markup.ts';
import { runtime_session } from './session.ts';
import { resolved_urls } from './resolved-url.ts';
import { warn } from '../messages/core.ts';

type SheetStates = {
	loading: {};
	loaded: {};
	failed: {};
};

const sheet_steps = {
	loading: ['loaded', 'failed'],
	loaded: [],
	failed: []
} as const;

const sheet_definition = $machine<SheetStates>()({
	name: 'region-sheet',
	initial: 'loading',
	steps: sheet_steps
});

/**
 * The download of a region stylesheet (the `<link>` an answer lifted into the head, or one already
 * there with the same href): `loading`, then `loaded` or `failed`. "In the head" is not "loaded", and
 * a link whose download failed never loads, nor fires `load` or `error` again, so it stays `failed`:
 * an answer that finds the sheet waits only on a loading one, and puts a failed one back with a fresh
 * link, which asks for it again (#274).
 */
export type RegionSheet = Run<SheetStates, typeof sheet_steps>;

const sheets = new WeakMap<HTMLLinkElement, RegionSheet>();

/**
 * The download of a stylesheet link, watched from the first time an answer looks at it. A link made
 * here is watched before it goes into the head, so it never misses its `load` or `error`. One that was
 * there first (the server's) counts as loaded once it has a `sheet`; one with no `sheet` yet is still
 * loading. (Chromium gives a failed link an empty sheet, so a server link that failed before anyone
 * looked counts as loaded: the page's own sheets are the page's.)
 */
export function sheet_of(link: HTMLLinkElement): RegionSheet {
	const known = sheets.get(link);
	if (known !== undefined) return known;
	const s = $machine.$run(sheet_definition);
	sheets.set(link, s);
	const visit = s.visit();
	visit.listen(link, 'load', () => s.$go('loaded'));
	visit.listen(link, 'error', () => s.$go('failed'));
	if (link.sheet !== null) s.$go('loaded');
	return s;
}

const used_by = new WeakMap<Element, readonly Element[]>();

/** `region` painted an answer that uses `sheets` (in place of the ones its answer before used). A
 *  sheet a navigation took out while the answer was on its way goes back, or the same sheet already
 *  in the head stands for it. */
export function use_sheets(region: Element, sheets: readonly Element[]): void {
	used_by.set(
		region,
		sheets.map((s) => (s.isConnected ? s : place_sheet(s, placed_as.get(s)!)))
	);
}

const waiting_on = registry.keyed<Element, readonly Element[]>();

/**
 * `region` waits to paint an answer that uses `sheets`, for as long as `owner` (its lifetime) is
 * open: until the returned end is called (the answer is ready to paint, or never will), or a newer
 * answer of the region takes its place. Meanwhile they are the region's sheets, so a navigation that
 * keeps the region keeps them, and their downloads go on (test/browser/layout-hole-sheet-nav.test.ts).
 */
export function wait_on_sheets(
	region: Element,
	sheets: readonly Element[],
	owner: Life
): () => void {
	return waiting_on.set(region, sheets, owner);
}

/** How a sheet is found in the head: a selector (its kind and key), or, for a stylesheet link or
 *  an inlined region style, the URL it is for, compared resolved, as a server's relative href and a
 *  preloader's full URL differ. */
export type SameSheet = string | { readonly href: string };

const STYLESHEET_REL_RE = /(?:^|\s)stylesheet(?:\s|$)/i;
const ALTERNATE_REL_RE = /(?:^|\s)alternate(?:\s|$)/i;
const placed_as = new WeakMap<Element, SameSheet>();

/**
 * Whether `link` is a parked stylesheet: the disabled stand-in Kit leaves for a sheet it put inline
 * in the page's own `<style>`. It never loads and styles nothing, so it is not the sheet it names
 * (test/browser/nav-parked-sheet.test.ts). A link the app disabled keeps its own media, and is the
 * app's sheet still.
 */
export function parked_sheet(link: Element): boolean {
	return link.hasAttribute('disabled') && link.getAttribute('media') === '(max-width: 0)';
}

const is_sheet = (l: HTMLLinkElement): boolean =>
	STYLESHEET_REL_RE.test(l.rel) && !ALTERNATE_REL_RE.test(l.rel) && !parked_sheet(l);

export function find_sheet(same: SameSheet): Element | null {
	if (typeof same === 'string') return document.head.querySelector(same);
	for (const node of document.head.querySelectorAll(`link, style[${OGYGIA_REGION_CSS}]`)) {
		if (node.localName === 'link') {
			const l = node as HTMLLinkElement;
			if (is_sheet(l) && l.href === same.href) return l;
			continue;
		}
		const value = node.getAttribute(OGYGIA_REGION_CSS)?.trim();
		if (!value) continue;
		const url = resolved_urls.resolve(value, document.baseURI);
		if (url !== null && url.href === same.href) return node;
	}
	return null;
}

/**
 * Put a region's `sheet` in the head as a fresh load of the page has it, or give back the sheet
 * already there that `same` finds. Region CSS styles go first,
 * after the ones already there, so they keep the answer's order and the page's own sheets win; the
 * rest go last. A put-back finds and places the sheet by the same rule. The page owns what it places,
 * so a navigation that leaves no region using it takes it out.
 */
export function place_sheet(sheet: Element, same: SameSheet): Element {
	const head = document.head;
	let placed = find_sheet(same);
	if (placed === null) {
		runtime_session.claim_page_head(sheet);
		if (sheet.localName === 'style' && sheet.hasAttribute(OGYGIA_REGION_CSS)) {
			let at = head.firstElementChild;
			while (at !== null && at.localName === 'style' && at.hasAttribute(OGYGIA_REGION_CSS))
				at = at.nextElementSibling;
			placed = head.insertBefore(sheet, at);
		} else placed = head.appendChild(sheet);
	}
	placed_as.set(placed, same);
	return placed;
}

/**
 * The sheets island files' loads bring, by URL: what each module lists, the head link that stands
 * for each URL once claimed, and what each region runs. A load claims the links in the head its
 * module lists; one that comes later (a dynamic import's CSS comes when the import runs) is claimed
 * when a navigation reads the head, the only time a claim counts, and only for a region on the page
 * that runs a file listing it: a file no region on the page runs claims nothing there
 * (test/browser/region-sheets-claim.test.ts), and a kept region's file claims on any page the region
 * lives on (test/browser/nav-code-sheet-kept.test.ts). Nothing watches the head between: a sheet
 * that never comes, or that its code moves out of the head as it comes, holds nothing
 * (test/browser/region-sheets-watch.test.ts). A page-owned link stands for its URL as a claimed one
 * does (#3159).
 *
 * Known limit: a sheet a file's code adds after the file's last region left the page is never
 * claimed. It stays the page's third party's, so its CSS stays on later pages, as with a link no
 * file lists: by URL alone it is not told apart from a third party's link with that URL
 * (test/browser/region-sheets-claim.test.ts).
 */
export class CodeSheets {
	readonly #brought_by = new WeakMap<object, readonly string[]>();
	readonly #links = new Map<string, Element>();
	readonly #used_by = new WeakMap<Element, readonly string[]>();

	/** `module` (the island file at `file`) landed: note the sheets it lists and claim those in the
	 *  head; the rest at the first navigation after the preloader adds them. */
	note(module: unknown, file: string): void {
		const hrefs = listed_sheets(module, file);
		if (hrefs.length === 0) return;
		this.#brought_by.set(module as object, hrefs);
		this.#claim(new Set(hrefs));
	}

	/** `region` runs `module`: it uses the sheets the module lists, and one a navigation took out
	 *  goes back. */
	use(region: Element, module: object): void {
		const hrefs = this.#brought_by.get(module);
		if (hrefs === undefined) return;
		this.#used_by.set(region, hrefs);
		for (const href of hrefs) {
			const s = this.#links.get(href);
			if (s !== undefined && !s.isConnected) this.#links.set(href, place_sheet(s, { href }));
		}
	}

	/** Add the head links `region` uses to `used`. */
	add_used(region: Element, used: Set<Element>): void {
		const hrefs = this.#used_by.get(region);
		if (hrefs === undefined) return;
		for (const href of hrefs) {
			const s = this.#links.get(href);
			if (s?.isConnected) used.add(s);
		}
	}

	/** Take as the link for each URL a file one of `regions` (those in the document) runs lists the
	 *  stylesheet link in the head with that URL, where no link stands for it yet. */
	claim(regions: Iterable<Element>): void {
		const wanted = new Set<string>();
		for (const region of regions) {
			if (!region.isConnected) continue;
			for (const href of this.#used_by.get(region) ?? []) wanted.add(href);
		}
		this.#claim(wanted);
	}

	#claim(wanted: ReadonlySet<string>): void {
		if (wanted.size === 0) return;
		const session = runtime_session;
		for (const n of document.head.children) {
			const href = (n as HTMLLinkElement).href;
			if (n.localName !== 'link' || !wanted.has(href) || this.#links.has(href)) continue;
			if (!is_sheet(n as HTMLLinkElement)) continue;
			if (session.island_head.has(n)) continue;
			if (!session.page_head.has(n)) {
				n.setAttribute(OGYGIA_REGION_CSS, '');
				session.claim_page_head(n);
			}
			this.#links.set(href, n);
		}
	}
}

const say_unread: (file: string) => void = $rules(function say_unread(file: string): void {
	warn('island_sheets_unread', { file });
});

function listed_sheets(module: unknown, file: string): readonly string[] {
	if (typeof module !== 'object' || module === null) return [];
	const list = (module as Record<string, unknown>)[ISLAND_SHEETS_EXPORT];
	if (!Array.isArray(list) || list.some((href) => typeof href !== 'string')) {
		if (list !== undefined) say_unread(file);
		return [];
	}
	const out: string[] = [];
	for (const href of list) {
		const url = resolved_urls.resolve(href, file);
		if (url !== null) out.push(url.href);
	}
	return out;
}

const code_sheets = new CodeSheets();

/**
 * Note the stylesheets the island file at `url` brings, once `loading` (its load) lands: the URLs
 * its module lists under `__og_css` (contract/island-sheets.ts: the build lists every CSS file the
 * file's chunks preload, dynamic imports included). A head link with one of those URLs that no one
 * else owns becomes a page-owned region sheet, now or, added later, at a navigation while a region
 * that runs the module is on the page, for the regions that run it: in while one of them is on the
 * page, out after a navigation that leaves none (#966). The page's own link with one of those URLs counts as used by those regions
 * too, so it stays while one of them does (#3159). A link with another URL is not this file's, whatever loads at the same time
 * (#3068). A module that lists none (dev, whose CSS is no link; a peer's build from before the
 * list), or lists them in a shape other than an array of strings (a peer's build after a change to
 * it: `island_sheets_unread` in dev and rules builds), claims no sheet: what its load added stays
 * the page's third party's, as a router keeps any head node it did not place
 * (test/browser/region-sheets-place.test.ts, test/browser/region-sheets-watch.test.ts).
 */
export function note_code_sheets<T>(url: string, loading: Promise<T>): Promise<T> {
	if (typeof document === 'undefined') return loading;
	return loading.then((module) => {
		const file = resolved_urls.resolve(url, document.baseURI);
		if (file !== null) code_sheets.note(module, file.href);
		return module;
	});
}

/**
 * `region` runs `module`: it uses the sheets the module lists, and a navigation that took them out
 * (the module stays loaded, so its preloader never adds them again) puts them back, as a fresh load
 * of this page has them.
 */
export function use_code_sheets(region: Element, module: object): void {
	code_sheets.use(region, module);
}

/** The head nodes the regions on the page use, and the islands they are (fingerprints). */
export interface SheetsInUse {
	readonly used: ReadonlySet<Element>;
	readonly owners: ReadonlySet<string>;
}

/** What the regions on the page use (the sheets of the answer each painted, and of the one it waits
 *  to paint) and own, read for a navigation's reads of the page's head and its release of the head
 *  nodes it left (./head-release.ts), after claiming the sheets island files' code added since the
 *  last read (`CodeSheets`). "On the page" is read from the document: a region the swap took out
 *  leaves `connected_regions` only at its teardown, a microtask later, and uses no sheet from the
 *  moment it left (#799, test/browser/nav-region-sheet-left.test.ts). */
export function sheets_in_use(): SheetsInUse {
	code_sheets.claim(connected_regions);
	const used = new Set<Element>();
	const owners = new Set<string>();
	for (const region of connected_regions) {
		if (!region.isConnected) continue;
		const sheets = used_by.get(region);
		if (sheets !== undefined) for (const s of sheets) used.add(s);
		const waiting = waiting_on.get(region);
		if (waiting !== undefined) for (const s of waiting) used.add(s);
		code_sheets.add_used(region, used);
		const fp = region.getAttribute(OG_FP);
		if (fp) owners.add(fp);
	}
	return { used, owners };
}
