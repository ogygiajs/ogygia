/**
 * The upstream pages are CommonMark (GitHub's dialect), and mdsvex 1.x reads its own (PFM), where
 * `*x*` is strong, not emphasis. This Vite pre-transform migrates each page in memory, with
 * `@mdsvex/migrate`, before anything else reads it, so it renders as its authors wrote it. GitHub
 * alerts (`> [!NOTE]`) stay alerts: the admonitions parse plugin reads them.
 */
import { migrate } from '@mdsvex/migrate';
import type { Plugin } from 'vite';
import { is_script_request } from '@ogygia/compiler';

const MARKDOWN_RE = /\.md$/;
const ALERT_G = /^((?:>[ \t]?)+)\[!([A-Z]+)\]/gm;
const KEPT_OPEN = String.fromCharCode(0xe000);
const KEPT_CLOSE = String.fromCharCode(0xe001);
const KEPT_G = new RegExp(`${KEPT_OPEN}([A-Z]+)${KEPT_CLOSE}`, 'g');

/** One CommonMark page as mdsvex's dialect, its GitHub alerts as written. */
export function to_pfm(md: string): string {
	const held = md.replace(
		ALERT_G,
		(_, quote: string, name: string) => `${quote}${KEPT_OPEN}${name}${KEPT_CLOSE}`
	);
	return migrate(held).replace(KEPT_G, (_, name: string) => `[!${name}]`);
}

/** The Vite plugin: list it first, before `expandTypes()` and `content()`. */
export function commonmark(): Plugin {
	return {
		name: 'svelte-dev-commonmark',
		enforce: 'pre',
		transform(code, id) {
			if (!MARKDOWN_RE.test(id.split('?')[0]!) || !is_script_request(id)) return null;
			return { code: to_pfm(code), map: null };
		}
	};
}
