const KEY = Symbol.for('ogygia.class-downloads');

function failures(): Map<string, unknown> {
	const g = globalThis as Record<symbol, unknown>;
	return ((g[KEY] as Map<string, unknown> | undefined) ??= new Map());
}

/** Notes how the last load of the transportable class module at `path` went: `undefined` when it
 *  loaded, else its failure, which the decode's `transportable_class_missing` then carries as its
 *  `cause`, so the wake tries again on its code's rule (#2280). Kept under a `Symbol.for` key, as
 *  the class registry is: the codec that decodes can be another bundle's copy of this module. */
export function note_class_download(path: string, failure: unknown): void {
	if (failure === undefined) failures().delete(path);
	else failures().set(path, failure);
}

/** The failure of the last load of the module that holds the class `tag` (`<path>#<export>`), or
 *  `undefined` when it loaded or was never asked for. */
export function class_download_failure(tag: string): unknown {
	return failures().get(tag.slice(0, tag.lastIndexOf('#')));
}
