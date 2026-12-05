import { say, type Life } from '@ogygia/machine';

/** How a class module's loads failed for good: no response came on any try (`dropped`), a
 *  download got an answer and the module still did not load (`failed`: an error status, or a
 *  module it imports that failed), its loader refused its URL (`refused`: on no origin the page
 *  loads code from), its file came and its code threw as it ran (`threw`), or its loader could not
 *  tell which (`unknown`: a module that shares its chunk). */
export type ClassFailure = 'dropped' | 'failed' | 'refused' | 'threw' | 'unknown';

/** The failures no later try heals, so a give-up for them lasts for the tab: the server answered,
 *  or the code itself threw. */
export const FOR_TAB: ReadonlySet<ClassFailure> = new Set<ClassFailure>(['failed', 'threw']);

type GivenUp = { readonly failure: ClassFailure; readonly until: Life | null };

type Downloads = { failures: Map<string, unknown>; given_up: Map<string, GivenUp[]> };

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
 *  visit): by that page, or for the tab; `null` when it was not. With no `owner`, by any holder
 *  still open, a navigation in flight included: never what a page reads by, only what a look at
 *  the whole record asks. */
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

/** How many reads of a failed value threw in this tab, and what the last one threw: a render that
 *  threw after the count moved read a value no render can read. Kept on the global
 *  `Symbol.for('ogygia.failed-value-reads')`, which a hydrate reads with no import of this module. */
export type FailedReads = { count: number; last: unknown };

const READS = Symbol.for('ogygia.failed-value-reads');

const fail_read = (error: unknown) => (): never => {
	const g = globalThis as Record<symbol, FailedReads | undefined>;
	const reads = (g[READS] ??= { count: 0, last: undefined });
	reads.count++;
	reads.last = error;
	throw error;
};

const FAILED = Symbol.for('ogygia.failed-value');

/** The error the failed value `value` throws where it is read, or `undefined` for any other value:
 *  read without reading the value, so a compare of two values (page facts against the page data)
 *  can tell a failed one, and which class it failed for. */
export function failed_value_error(value: unknown): unknown {
	return typeof value === 'object' && value !== null
		? (value as Record<symbol, unknown>)[FAILED]
		: undefined;
}

function failed_value(error: unknown): object {
	const fail = fail_read(error);
	return new Proxy(
		{},
		{
			get: (_target, key) => {
				if (key === FAILED) return error;
				if (key !== 'toJSON') fail();
			},
			set: fail,
			has: fail,
			ownKeys: fail,
			getOwnPropertyDescriptor: fail,
			defineProperty: fail,
			deleteProperty: fail,
			getPrototypeOf: fail,
			setPrototypeOf: fail,
			isExtensible: fail,
			preventExtensions: fail
		}
	);
}

/**
 * A page value's reviver (the page seed, page facts, a streamed page value, a remote seed, a
 * provided context) over `inner`, the hub's: an instance whose class is not loaded (its module
 * failed, or was never loaded here) reads as a failed value, which throws the decode's
 * `transportable_class_missing` where it is read (#2296). The page said its give-up already
 * (../runtime/wire-classes.ts); a region that reads it fails with it. Any other failure is the
 * decode's.
 */
export function page_value_reviver(inner: (ref: never) => unknown): (ref: never) => unknown {
	return (ref) => {
		try {
			return inner(ref);
		} catch (error) {
			if ((error as { code?: unknown } | null)?.code !== 'transportable_class_missing') throw error;
			say_unimported(error as Error);
			return failed_value(error);
		}
	};
}

const unimported = import.meta.env?.DEV ? say() : null;

const say_unimported: (error: Error) => void = $dev(function say_unimported(error: Error): void {
	if (error.cause === undefined) unimported?.once(error.message, () => console.warn(error));
});
