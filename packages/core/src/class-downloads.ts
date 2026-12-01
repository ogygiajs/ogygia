import type { Life } from '@ogygia/machine';

/** How a class module's loads failed for good: no response came on any try (`dropped`), a
 *  download got an answer and the module still did not load (`failed`: an error status, or a
 *  module it imports that failed), or its loader could not tell which (`unknown`: a module that
 *  shares its chunk). */
export type ClassFailure = 'dropped' | 'failed' | 'unknown';

type GivenUp = { readonly failure: ClassFailure; readonly until: Life | null };

type Downloads = { failures: Map<string, unknown>; given_up: Map<string, GivenUp[]> };

// @why 0.17 keeps a bare Map of failures under `ogygia.class-downloads`, and a page can hold a 0.17 copy beside this one (a federated host and remote), so this record takes its own key (test: class-downloads-old-key.test.ts › a 0.17 copy’s Map under the old key does not break the record, and the record leaves it as it was)
const KEY = Symbol.for('ogygia.class-download-record');

function downloads(): Downloads {
	const g = globalThis as Record<symbol, unknown>;
	return ((g[KEY] as Downloads | undefined) ??= { failures: new Map(), given_up: new Map() });
}

const path_of = (tag: string): string => {
	const hash = tag.lastIndexOf('#');
	return hash === -1 ? tag : tag.slice(0, hash);
};

/** Notes how the last load of the transportable class module at `path` went: `undefined` when it
 *  loaded, else its failure, which the decode's `transportable_class_missing` then carries as its
 *  `cause`, so the wake tries again on its code's rule (#2280). A load that worked clears the
 *  module's give-ups ({@link give_up_class}). Kept under a `Symbol.for` key, as the class registry
 *  is: the codec that decodes can be another bundle's copy of this module. */
export function note_class_download(path: string, failure: unknown): void {
	if (failure === undefined) {
		downloads().failures.delete(path);
		downloads().given_up.delete(path);
	} else downloads().failures.set(path, failure);
}

/** The failure of the last load of the module that holds the class `tag` (`<path>#<export>`, or
 *  the module's path), or `undefined` when it loaded or was never asked for. */
export function class_download_failure(tag: string): unknown {
	return downloads().failures.get(path_of(tag));
}

/**
 * Gives up the module of the class `tag` (or a module path): its loads failed for good
 * (`failure`), and a page value (the page seed, a provided context) reads an instance of its
 * classes as missing from then on ({@link page_value_reviver}), so no region fails for a value
 * only some of them read (#2289). A give-up is its page's: it lasts while `until` (that page's
 * visit) is open, or for the tab when `null`. `true` the first time for its module and that page.
 * Each page that reads the class says `transportable_class_missing` itself, once
 * (../runtime/wire-classes.ts), a tab-wide give-up included.
 */
export function give_up_class(tag: string, failure: ClassFailure, until: Life | null): boolean {
	if (class_give_up(tag, until) !== null) return false;
	open_give_ups(path_of(tag)).push({ failure, until });
	return true;
}

/** How the module of the class `tag` was given up ({@link give_up_class}) for `owner` (a page's
 *  visit): by that page, or for the tab; `null` when it was not. With no `owner`, by any page
 *  still open (a decode of a page value, which runs once its own page settled the class). */
export function class_give_up(tag: string, owner?: Life | null): ClassFailure | null {
	for (const given of open_give_ups(path_of(tag)))
		if (owner === undefined || given.until === null || given.until === owner) return given.failure;
	return null;
}

/** Whether the module of the class `tag` is given up for `owner` ({@link class_give_up}). */
export function class_given_up(tag: string, owner?: Life | null): boolean {
	return class_give_up(tag, owner) !== null;
}

function open_give_ups(path: string): GivenUp[] {
	const all = downloads().given_up;
	const open = (all.get(path) ?? []).filter((g) => g.until === null || !g.until.closed);
	all.set(path, open);
	return open;
}

/**
 * A page value's reviver (the page seed, a provided context) over `inner`, the hub's: an instance
 * of a class whose module was given up ({@link give_up_class}) reads as `undefined`, the failure
 * said already; any other failure is the decode's.
 */
export function page_value_reviver(inner: (ref: never) => unknown): (ref: never) => unknown {
	return (ref) => {
		try {
			return inner(ref);
		} catch (error) {
			const tag = (ref as { t?: unknown } | null)?.t;
			if (typeof tag === 'string' && class_given_up(tag)) return undefined;
			throw error;
		}
	};
}
