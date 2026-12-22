/**
 * The browser guard (§4.1): `@ogygia/flags` in a browser bundle fails at once.
 *
 * @packageDocumentation
 */
import { OgygiaError } from './messages.ts';

throw new OgygiaError('flags_imported_in_browser');
