/**
 * One protocol for "a value read for a request": router gates, page slots, mounts, flags members.
 * The key is a registered symbol, so a plugin package and core agree on it across copies.
 *
 * @packageDocumentation
 */

/** The key a `Readable` reads through. */
export const READ: unique symbol = Symbol.for('ogygia.read') as never;

/** A value read for a request. */
export interface Readable<T> {
	[READ](event: { request: Request }): Promise<T>;
}

/** A `Readable` of `read`: sync or async, it always answers a promise. */
export function readable<T>(read: (event: { request: Request }) => T | Promise<T>): Readable<T> {
	return {
		[READ]: async (event) => read(event)
	};
}
