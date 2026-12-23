import { registry } from '@ogygia/machine';
import type { Life, Run } from '@ogygia/machine';
import { connected_regions } from './connected.ts';
import { OG_FP, OGYGIA_REGION_CSS } from '../wire-markup.ts';
import { runtime_session } from './session.ts';
import { resolved_urls } from './resolved-url.ts';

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

/** How a sheet is found in the head: a selector (its kind and key), or, for a stylesheet link, the
 *  URL it loads, compared resolved, as a server's relative href and a preloader's full URL differ. */
export type SameSheet = string | { readonly href: string };

const STYLESHEET_REL_RE = /(?:^|\s)stylesheet(?:\s|$)/i;
const placed_as = new WeakMap<Element, SameSheet>();

function find_same(same: SameSheet): Element | null {
	if (typeof same === 'string') return document.head.querySelector(same);
	for (const l of document.head.querySelectorAll('link'))
		if (STYLESHEET_REL_RE.test(l.rel) && l.href === same.href) return l;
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
	let placed = find_same(same);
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

const brought_by = new WeakMap<object, readonly Element[]>();
const code_sheets = new WeakSet<Element>();
const code_used_by = new WeakMap<Element, readonly Element[]>();

/**
 * Note the stylesheets `loading` (the load of the island file at `url`) puts in the head: each new
 * link under the file's own folder (the build's, where its CSS assets live) that no one else owns
 * becomes a page-owned region sheet, for the regions that run the module it resolves to. A bundler's
 * preloader adds the CSS a file's chunks need as the file runs, and nothing else marks it (#966):
 * these code sheets follow the rule of an answer's sheets, in while one region that runs the file is
 * on the page, out after a navigation that leaves none.
 */
export function note_code_sheets<T>(url: string, loading: Promise<T>): Promise<T> {
	if (typeof document === 'undefined') return loading;
	const before = new Set<Element>(document.head.children);
	return loading.then((module) => {
		const file = resolved_urls.resolve(url, document.baseURI);
		if (file === null) return module;
		let dir: string;
		try {
			dir = new URL('.', file.href).href;
			// oxlint-disable-next-line ogygia/no-silent-failures -- not a base URL (data:, blob:), so no folder of its own to own sheets in
		} catch {
			return module;
		}
		const sheets: Element[] = [];
		const session = runtime_session;
		for (const n of document.head.children) {
			if (before.has(n) || n.localName !== 'link') continue;
			if (!code_sheets.has(n)) {
				if (!STYLESHEET_REL_RE.test(n.getAttribute('rel') ?? '')) continue;
				if (session.page_head.has(n) || session.island_head.has(n)) continue;
				if (!(n as HTMLLinkElement).href.startsWith(dir)) continue;
				n.setAttribute(OGYGIA_REGION_CSS, '');
				session.claim_page_head(n);
				code_sheets.add(n);
			}
			sheets.push(n);
		}
		if (sheets.length > 0 && typeof module === 'object' && module !== null)
			brought_by.set(module, sheets);
		return module;
	});
}

/**
 * `region` runs `module`: it uses the sheets the module's load brought, and a navigation that took
 * them out (the module stays loaded, so its preloader never adds them again) puts them back, as a
 * fresh load of this page has them.
 */
export function use_code_sheets(region: Element, module: object): void {
	const sheets = brought_by.get(module);
	if (sheets === undefined) return;
	code_used_by.set(
		region,
		sheets.map((s) => (s.isConnected ? s : place_sheet(s, { href: (s as HTMLLinkElement).href })))
	);
}

/** The head nodes the regions on the page use, and the islands they are (fingerprints). */
export interface SheetsInUse {
	readonly used: ReadonlySet<Element>;
	readonly owners: ReadonlySet<string>;
}

/** What the regions on the page use (the sheets of the answer each painted, and of the one it waits
 *  to paint) and own, read for a navigation's release of the head nodes it left (./head-release.ts). "On the page" is read from the document: a region the swap took out
 *  leaves `connected_regions` only at its teardown, a microtask later, and uses no sheet from the
 *  moment it left (#799, test/browser/nav-region-sheet-left.test.ts). */
export function sheets_in_use(): SheetsInUse {
	const used = new Set<Element>();
	const owners = new Set<string>();
	for (const region of connected_regions) {
		if (!region.isConnected) continue;
		const sheets = used_by.get(region);
		if (sheets !== undefined) for (const s of sheets) used.add(s);
		const waiting = waiting_on.get(region);
		if (waiting !== undefined) for (const s of waiting) used.add(s);
		const code = code_used_by.get(region);
		if (code !== undefined) for (const s of code) used.add(s);
		const fp = region.getAttribute(OG_FP);
		if (fp) owners.add(fp);
	}
	return { used, owners };
}
