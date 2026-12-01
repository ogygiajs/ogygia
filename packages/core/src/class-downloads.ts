import type { Life } from '@ogygia/machine';

/** How a class module's loads failed for good: no response came on any try (`dropped`), or a
 *  download got an answer and the module still did not load (`failed`: an error status, or a
 *  module it imports that failed). */
export type ClassFailure = 'dropped' | 'failed';

type GivenUp = { readonly failure: ClassFailure; readonly until: Life | null };

type Downloads = { failures: Map<string, unknown>; given_up: Map<string, GivenUp> };

const KEY = Symbol.for('ogygia.class-downloads');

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
 *  `cause`, so the wake tries again on its code's rule (#2280). Kept under a `Symbol.for` key, as
 *  the class registry is: the codec that decodes can be another bundle's copy of this module. */
export function note_class_download(path: string, failure: unknown): void {
	if (failure === undefined) downloads().failures.delete(path);
	else downloads().failures.set(path, failure);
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
 * only some of them read (#2289). A give-up lasts while `until` (a page's visit) is open, or for
 * the tab when `null`. `true` the first time for its module while it lasts: the caller then says
 * `transportable_class_missing`, once.
 */
export function give_up_class(tag: string, failure: ClassFailure, until: Life | null): boolean {
	if (class_given_up(tag)) return false;
	downloads().given_up.set(path_of(tag), { failure, until });
	return true;
}

/** Whether the module of the class `tag` is given up ({@link give_up_class}), and the give-up
 *  still lasts. */
export function class_given_up(tag: string): boolean {
	const given = downloads().given_up.get(path_of(tag));
	return given !== undefined && (given.until === null || !given.until.closed);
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
