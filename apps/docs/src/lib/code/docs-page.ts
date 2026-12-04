import { is_script_request } from '@ogygia/compiler';

const MARKDOWN_RE = /\.(svx|md)$/;
const PRESET_RE = /[?&]og_preset=/;

/** A module the docs' own markdown passes rewrite: a page compiled as a docs page, not as text and
 *  not as a content preset's variant (the /playground pages), which compiles with its preset alone. */
export const is_docs_page = (id: string): boolean =>
	MARKDOWN_RE.test(id.split('?')[0]!) && is_script_request(id) && !PRESET_RE.test(id);
