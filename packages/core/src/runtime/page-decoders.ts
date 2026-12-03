/**
 * THE DECODERS OF A PAGE VALUE. Every value the page holds for its regions (the page seed, page
 * facts, a streamed page value, the remote seed, a provided context) decodes through these: an
 * instance whose class did not load reads as a failed value, which throws where it is read, so
 * only the regions that read it fail and the rest of the value reads (#2296, #2303).
 *
 * @packageDocumentation
 */
import { boot_link_or_null } from './lazy-link.ts';
import { L_PAGE_VALUE_REVIVER } from './boot-link-index.ts';
import { REF_WIRE_KEY } from '../ref-key.ts';

type Decoders = Record<string, (payload: never) => unknown>;

/** `decoders` (the app's transport decoders, or the hub's) for a page value: their wired-class
 *  reviver made the page's (../class-downloads.ts `page_value_reviver`); as given in a build without wired
 *  classes, or where no boot handed its link. */
export function page_value_decoders<T extends Decoders>(decoders: T): T {
	const lenient = boot_link_or_null()?.[L_PAGE_VALUE_REVIVER];
	if (!lenient || !(REF_WIRE_KEY in decoders)) return decoders;
	return { ...decoders, [REF_WIRE_KEY]: lenient(decoders[REF_WIRE_KEY]!) };
}
