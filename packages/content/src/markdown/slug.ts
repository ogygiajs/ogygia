const SLUG_STRIP_NON_ALNUM = /[^\p{L}\p{N} \-_]/gu;
const SLUG_WS_UNDER = /[\s_]+/g;
const SLUG_MULTI_DASH = /-+/g;
const SLUG_EDGE_DASH = /^-|-$/g;

/** GitHub-ish slug: lowercase, strip punctuation, spaces → dashes. */
export function slugify(text: string): string {
	return text
		.toLowerCase()
		.trim()
		.replace(SLUG_STRIP_NON_ALNUM, '')
		.replace(SLUG_WS_UNDER, '-')
		.replace(SLUG_MULTI_DASH, '-')
		.replace(SLUG_EDGE_DASH, '');
}
