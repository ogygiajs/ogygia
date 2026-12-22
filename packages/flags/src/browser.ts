/**
 * The browser guard (§4.1): `@ogygia/flags` in a browser bundle fails at once. It names every value
 * the server entry exports, so a bundle that imports one links and this error is what it sees, never
 * a missing export.
 *
 * @packageDocumentation
 */
import { OgygiaError } from './messages.ts';

export type * from './types.ts';

const guard = (): never => {
	throw new OgygiaError('flags_imported_in_browser');
};

guard();

export {
	guard as FORCED,
	guard as MEMBER,
	guard as carried,
	guard as defineAdapter,
	guard as defineFlags,
	guard as overrides,
	guard as stored
};
