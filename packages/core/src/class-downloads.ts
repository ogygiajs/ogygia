/** How a class module's load failed for good: no response came on any try (`dropped`), or the
 *  server answered and it still did not load (`answered`: a file a newer deploy removed). */
export type ClassFailure = 'dropped' | 'answered';

type Downloads = {
	/** each module path's last failed load */
	failures: Map<string, unknown>;
	/** each module path given up, and how it failed */
	given_up: Map<string, ClassFailure>;
	/** the class tag each `transportable_class_missing` error names */
	missing: WeakMap<object, string>;
};

const KEY = Symbol.for('ogygia.class-downloads');

function downloads(): Downloads {
	const g = globalThis as Record<symbol, unknown>;
	return ((g[KEY] as Downloads | undefined) ??= {
		failures: new Map(),
		given_up: new Map(),
		missing: new WeakMap()
	});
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

/** Notes the class `tag` a decode's `transportable_class_missing` error names. */
export function note_class_missing(error: object, tag: string): void {
	downloads().missing.set(error, tag);
}

/** The class tag the nearest `transportable_class_missing` in `error`'s cause chain names, or
 *  `null` when none does. */
export function missing_class_tag(error: unknown): string | null {
	for (let at = error, depth = 0; at != null && depth < 8; depth++) {
		const tag = typeof at === 'object' ? downloads().missing.get(at) : undefined;
		if (tag !== undefined) return tag;
		at = (at as { cause?: unknown }).cause;
	}
	return null;
}

/**
 * Gives up the module of the class `tag` (or a module path) for the life of the tab: its loads
 * failed for good (`failure`), as a wake's tries ran out or a navigation's load did. From then on a
 * page value (the page seed, a provided context) reads an instance of its classes as missing
 * ({@link page_value_reviver}), so no region fails for a value only some of them read (#2289).
 * `true` the first time for its module: the caller then says `transportable_class_missing`, once.
 * (A leaf the boot and island-side code both import: it says nothing itself, as a message module
 * here would join the boot's graph.)
 */
export function give_up_class(tag: string, failure: ClassFailure): boolean {
	const given = downloads().given_up;
	const path = path_of(tag);
	if (given.has(path)) return false;
	given.set(path, failure);
	return true;
}

/** Whether the module of the class `tag` was given up ({@link give_up_class}). */
export function class_given_up(tag: string): boolean {
	return downloads().given_up.has(path_of(tag));
}

/** The {@link PageValueUnread} a page value's decode throws for `error`, or `null` when `error` is
 *  no failed load of a class not given up yet (a corrupt payload, or a class given up already,
 *  whose value its reviver could not stand in for): those read as no value, as before. */
export function page_value_unread(error: unknown, failed_load: boolean): PageValueUnread | null {
	const tag = failed_load ? missing_class_tag(error) : null;
	return tag === null || class_given_up(tag) ? null : new PageValueUnread(tag, error);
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
			const tag = missing_class_tag(error);
			if (tag !== null && class_given_up(tag)) return undefined;
			throw error;
		}
	};
}

/**
 * A page value (the page seed, a provided context) left unread by the failed load of the module of
 * the class `tag`, which it carries as its `cause`. The region's wake that read it tries again on
 * its code's rule; once its tries run out, or the server answered, it gives the class up
 * ({@link give_up_class}) and wakes again, reading the value as missing.
 */
export class PageValueUnread extends Error {
	readonly tag: string;
	constructor(tag: string, cause: unknown) {
		super(`a page value holds the class "${tag}", whose module did not load`, { cause });
		this.name = 'PageValueUnread';
		this.tag = tag;
	}
}
