import type { Plugin } from 'vite';
import { is_docs_page } from '../code/docs-page.ts';
import { DistStamp, extractModule } from './extract.ts';
import { spans } from './literal.ts';
import { renderModule } from './render.ts';

const DIRECTIVE = /^MODULE:\s*((?:ogygia|@ogygia\/[\w-]+)(?:\/[\w/-]+)?)\s*$/;
const CRLF_G = /\r\n/g;

/** The Vite plugin: list it before `content()`. */
export function expandApi(): Plugin {
	const stamp = new DistStamp();
	return {
		name: 'docs-expand-api',
		enforce: 'pre',
		buildStart() {
			stamp.forget();
		},
		watchChange(id) {
			if (id.endsWith('.d.ts')) stamp.forget();
		},
		async transform(code, id) {
			if (!is_docs_page(id)) return null;
			if (!code.includes('MODULE:')) return null;
			const md = code.replace(CRLF_G, '\n');
			const quotes = spans(md, ['block_quote']).flatMap(([start, end, text]) => {
				const name = DIRECTIVE.exec(text.trim())?.[1];
				return name ? [{ start, end, name }] : [];
			});
			if (!quotes.length) return null;
			let out = '';
			let at = 0;
			for (const { start, end, name } of quotes) {
				const mod = await extractModule(name, stamp);
				for (const file of mod.files) this.addWatchFile(file);
				out += md.slice(at, start) + renderModule(mod);
				at = end;
			}
			return { code: out + md.slice(at), map: null };
		}
	};
}
