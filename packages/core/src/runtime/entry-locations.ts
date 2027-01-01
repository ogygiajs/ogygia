import { import_file, import_stuck, reload_needed } from './import-again.ts';
import { code_url_or_refuse, is_location_of } from './code-origins.ts';
import { backoffAfter, net, STALE } from '@ogygia/machine';
import { plainFlights } from '@ogygia/machine';
import { rootLife } from '@ogygia/machine';
import { lru } from '@ogygia/machine';
import { rollover } from '../policies.ts';
import { OG_LOCATIONS } from '../wire-markup.ts';
import { browser_offline } from './network.ts';
import { document_address } from './document-address.ts';
import { resolved_urls } from './resolved-url.ts';
import { NEEDS_ATTR, needs_met, note_entry_needs } from './region-needs.ts';

const locations = lru<string, string>({ name: 'entry locations', max: 10_000 });

/** A load that fell back to its identity: who hears about it (the runtime registers the devtools
 *  and beacon reporter at boot). This module imports nothing: app code (a portable snippet) uses it
 *  too, and must not pull the runtime's reporting into the app's chunks. */
export type EntryFallbackReport = {
	entry: string;
	src: string;
	recovered: boolean;
};
let fallback_reporter: ((report: EntryFallbackReport) => void) | null = null;
export function on_entry_fallback(reporter: (report: EntryFallbackReport) => void): void {
	fallback_reporter = reporter;
}

function absolute(url: string, base?: string): string {
	return resolved_urls.resolve(url, base ?? location.href)?.href ?? url;
}

/** Remember where an entry is served from, and what it needs before it runs (`needs`: its region's
 *  `needs`, ./region-needs.ts). `base`: the document the pair was read from. Only the same island's
 *  built file on an allowed origin is kept (./code-origins.ts `is_location_of`): one element's `src`
 *  must not re-point the code of every region with its identity. */
export function note_entry_location(
	entry: string | null | undefined,
	src: string | null | undefined,
	base?: string,
	needs?: string | null
): void {
	if (!entry) return;
	note_entry_needs(entry, needs, base);
	if (!src || src === entry) return;
	set_location(absolute(entry, base), absolute(src, base));
}

function set_location(identity: string, location: string, only_new = false): void {
	if (only_new && locations.has(identity)) return;
	if (is_location_of(identity, location)) locations.set(identity, location);
}

/** The known location of an entry, or undefined. */
export function entry_location(entry: string, base?: string): string | undefined {
	return locations.size ? locations.get(absolute(entry, base)) : undefined;
}

const BUILD_MAP_ATTR = OG_LOCATIONS;
const build_map = plainFlights({
	name: 'build location map',
	run: (url: string) =>
		// oxlint-disable-next-line ogygia/no-silent-failures -- a map that could not be read is not kept: the next load asks again, and loads keep their stable URLs meanwhile
		net
			.fetch(url)
			.then((res) => (res.ok ? (res.json() as Promise<Record<string, string>>) : null))
			.catch(() => null)
			.then((map) => {
				if (!map) return false;
				for (const stable in map)
					set_location(absolute(stable, url), absolute(map[stable], url), true);
				return true;
			}),
	keep: (filled) => (filled ? Infinity : 0)
});

/**
 * Pin the build map's address to the page that wrote it, as `pin_region_urls` pins a region's: with
 * Kit's default `paths.relative` it is written relative to that page, and it is read lazily — after a
 * client navigation to another depth, resolved against the new address, it named a file that is not
 * there. The runtime calls this at boot, before any navigation.
 */
export function pin_build_map(): void {
	if (typeof document === 'undefined') return;
	const script = document.querySelector(`script[${BUILD_MAP_ATTR}]`);
	const href = script?.getAttribute(BUILD_MAP_ATTR);
	if (script && href) script.setAttribute(BUILD_MAP_ATTR, absolute(href));
}

function read_build_map(): Promise<unknown> | null {
	if (typeof document === 'undefined') return null;
	const href = document.querySelector(`script[${BUILD_MAP_ATTR}]`)?.getAttribute(BUILD_MAP_ATTR);
	if (!href) return null;
	return build_map.get(absolute(href));
}

const REGION_URL_ATTRS = ['entry', 'src', 'endpoint'] as const;

/**
 * PIN A REGION'S URLS TO THE PAGE THAT WROTE THEM. With Kit's default `paths.relative`, the server
 * writes `entry` / `src` / `endpoint` relative to the page it rendered (`../../_app/immutable/…`,
 * `../../__ogygia__?…`), and every reader resolves them against `location.href`. A region that stays
 * on the page through a client navigation (Kit's, or the router's) then resolved them against the
 * NEW address: its island imported `/a/b/_app/…` (a redirect to an HTML page), and a hole's key
 * changed with the depth of the page, so a swap kept the old region beside the new one. Resolved
 * once, where the address is still the right one — the element's connect, and a fetched document
 * against its own URL — they read the same on every page. Same origin only (a federated entry stays
 * as written); an absolute or root-absolute value is already pinned.
 */
export function pin_region_urls(el: Element, base?: string): void {
	for (const name of REGION_URL_ATTRS) {
		const value = el.getAttribute(name);
		if (!value || !(value.startsWith('./') || value.startsWith('../'))) continue;
		const url = resolved_urls.resolve(value, base ?? document_address());
		if (url !== null && url.origin === location.origin)
			el.setAttribute(name, url.pathname + url.search + url.hash);
	}
}

/** An island element's identity, its location and needs noted on the way (the one read every
 *  loader uses). */
export function island_entry_of(el: Element): string | null {
	const entry = el.getAttribute('entry');
	if (entry)
		note_entry_location(entry, el.getAttribute('src'), undefined, el.getAttribute(NEEDS_ATTR));
	return entry;
}

const current_maps = plainFlights({
	name: 'current build map',
	run: (file: string) =>
		// oxlint-disable-next-line ogygia/no-silent-failures -- a map that could not be read is not kept: the next ask reads again
		net
			.fetch(file, { cache: 'no-cache' })
			.then((res) => (res.ok ? (res.json() as Promise<Record<string, string>>) : null))
			.catch(() => null),
	keep: (map) => (map ? Infinity : 0)
});

function is_build_identity(entry: string): boolean {
	return absolute(entry).includes('/ogygia/og-region.');
}

function current_map_file(identity: string): string | null {
	const dir = identity.lastIndexOf('/ogygia/og-region.');
	return dir === -1 ? null : `${identity.slice(0, dir)}/ogygia.json`;
}

type Named = {
	location: string | null;
	let_go: () => void;
};

async function current_location(entry: string): Promise<Named | undefined> {
	const identity = absolute(entry);
	const file = current_map_file(identity);
	if (!file) return undefined;
	const pairs = await current_maps.get(file);
	if (!pairs || pairs === STALE) return undefined;
	const let_go = () =>
		current_maps.drop((_, kept) => kept.kind === 'kept' && kept.answer === pairs);
	for (const name in pairs)
		if (absolute(name, file) === identity) {
			const location = absolute(pairs[name], file);
			return { location: is_location_of(identity, location) ? location : null, let_go };
		}
	return { location: null, let_go };
}

function is_gone(url: string): Promise<boolean> {
	// oxlint-disable-next-line ogygia/no-silent-failures -- no answer is not "gone"; the import's own failure stands
	return net.fetch(url, { method: 'HEAD', cache: 'no-store' }).then(
		(res) => res.status === 404 || res.status === 410,
		() => false
	);
}

async function recover_entry<T>(entry: string, src: string, error: unknown): Promise<T> {
	const own = absolute(src);
	let moved = false;
	const waits = rootLife();
	try {
		for (let n = 1; n <= rollover.attempts; n++) {
			if (n > 1) {
				const wait = backoffAfter(rollover, n - 1);
				$await(
					waits.task(() => new Promise<void>((resolve) => waits.later(resolve, wait))),
					Promise.reject(error)
				);
			}
			const named = await current_location(entry);
			if (named === undefined) continue;
			const location = named.location;
			if (!location) break;
			if (n > 1 || location !== own) {
				const code = code_url_or_refuse(location, entry);
				moved = true;
				try {
					const module = await import_file<T>(code);
					fallback_reporter?.({ entry, src, recovered: true });
					return module;
				} catch (next: unknown) {
					error = next;
					if (browser_offline()) break;
				}
			}
			if (!(await is_gone(location))) break;
			named.let_go();
		}
	} finally {
		waits.close();
	}
	if (moved) fallback_reporter?.({ entry, src, recovered: false });
	throw error;
}

/**
 * Import an entry: its location when known (else this build's map names it, once read); failing that,
 * or with none anywhere, the CURRENT build's location — so an island on a page that outlived its build
 * still wakes, on the current code. `url`: what the caller resolved for the identity. What the entry
 * needs before it runs (./region-needs.ts) comes first.
 */
export function import_entry<T>(
	entry: string,
	url: string = entry_location(entry) ?? entry
): Promise<T> {
	const need = needs_met(entry);
	return need === null
		? import_entry_now<T>(entry, url)
		: need.then(() => import_entry_now<T>(entry, url));
}

function import_entry_now<T>(entry: string, url: string): Promise<T> {
	try {
		code_url_or_refuse(entry);
	} catch (refused) {
		return Promise.reject(refused);
	}
	if (entry_location(entry)) return load_entry<T>(entry, url);
	const map = read_build_map();
	return (map ?? Promise.resolve()).then(async () => {
		const located = entry_location(entry);
		if (located) return load_entry<T>(entry, located);
		return load_entry<T>(entry, (await current_location(entry))?.location || url);
	});
}

function load_entry<T>(entry: string, url: string): Promise<T> {
	let loaded: Promise<T>;
	try {
		loaded = import_file<T>(code_url_or_refuse(url, entry));
	} catch (refused) {
		return Promise.reject(refused);
	}
	return loaded.catch((error: unknown) => {
		if (browser_offline()) throw error;
		return recovered<T>(entry, url, error).catch(gave_up);
	});
}

function recovered<T>(entry: string, url: string, error: unknown): Promise<T> {
	if (is_build_identity(entry)) return recover_entry<T>(entry, url, error);
	const identity = absolute(entry);
	if (identity === absolute(url)) return Promise.reject(error);
	const retry = import_file<T>(code_url_or_refuse(identity, entry));
	const report = (recovered: boolean) => fallback_reporter?.({ entry, src: url, recovered });
	retry.then(
		() => report(true),
		() => report(false)
	);
	return retry;
}

async function gave_up(error: unknown): Promise<never> {
	const file = await import_stuck(error);
	if (file !== null) reload_needed(file, error);
	throw error;
}
