import type { Plugin } from 'vite';
import { is_docs_page } from '../code/docs-page.ts';
import type { WrittenPages } from '../code/written.ts';
import { DistStamp, extractModule } from './extract.ts';
import { spans } from './literal.ts';
import { renderModule } from './render.ts';

const DIRECTIVE = /^MODULE:\s*((?:ogygia|@ogygia\/[\w-]+)(?:\/[\w/-]+)?)\s*$/;
const CRLF_G = /\r\n/g;

/** The Vite plugin: list it before `content()`. It keeps where each line it writes was written in
 *  `written`. */
export function expandApi(written: WrittenPages): Plugin {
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
			const out = written.rewrite(id, code, md);
			let at = 0;
			for (const { start, end, name } of quotes) {
				const mod = await extractModule(name, stamp);
				for (const file of mod.files) this.addWatchFile(file);
				out.copy(at, start);
				out.generate(renderModule(mod), start);
				at = end;
			}
			out.copy(at, md.length);
			return { code: written.keep(id, out), map: null };
		}
	};
}
