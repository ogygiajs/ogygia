import MagicString from 'magic-string';
import type { Plugin } from 'vite';

const DEFAULT_EXPORT_RE = /^export default (?:function\s+)?([A-Za-z_$][\w$]*)/m;

/** A compiled Svelte server module with its component (the default export) marked, so a server
 *  render can tell it from a snippet when it is passed as a prop; null when it exports none. */
export function component_mark(
	code: string
): { code: string; map: ReturnType<MagicString['generateMap']> } | null {
	const name = DEFAULT_EXPORT_RE.exec(code)?.[1];
	if (name === undefined) return null;
	const s = new MagicString(code);
	s.append(`\n${name}[Symbol.for('ogygia.component')] = true;\n`);
	return { code: s.toString(), map: s.generateMap({ hires: 'boundary' }) };
}

/** The `ogygia:component-mark` post plugin: marks each Svelte module (`.svelte`, and the markup
 *  extensions `markup_exts` names) the server compiles. */
export function component_mark_plugin(markup_exts: () => readonly string[]): Plugin {
	return {
		name: 'ogygia:component-mark',
		enforce: 'post',
		transform(code, id) {
			if (this.environment.name === 'client') return null;
			if (!id.endsWith('.svelte') && !markup_exts().some((ext) => id.endsWith(ext))) return null;
			return component_mark(code);
		}
	};
}
