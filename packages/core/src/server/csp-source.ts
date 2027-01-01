import { createHash } from 'node:crypto';

/** One inline tag's hash source (`'sha256-…'`, as a policy lists it) and the kind of tag it is. */
export interface CspSource {
	readonly kind: 'script' | 'style';
	readonly hash: string;
}

/** The hash source of an inline tag of `kind` whose text is `text`. */
export function inline_source(text: string, kind: CspSource['kind'] = 'script'): CspSource {
	return { kind, hash: `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'` };
}
