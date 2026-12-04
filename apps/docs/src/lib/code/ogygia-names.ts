/**
 * Paints ogygia's own API green in a code block: the keys of an import's `with { … }` attributes
 * (`wake`, `render`, `margin`, …), the module names `'ogygia'`, `'ogygia/*'` and `'@ogygia/*'`, the
 * names imported from them, and each later use of those names in the same block (`<Region>`,
 * `ogygia.handle()`). The names come from the block's own import statements, so a variable of yours
 * that happens to be called `wake` stays its usual color.
 */
import type { ShikiTransformer, ThemedToken } from 'shiki';

/** The green, light then dark: 5.2:1 or more on the light paper and its code marks, 12:1 on the dark. */
export const OGYGIA_GREEN = { light: '#0c6b44', dark: '#7ff0c0' } as const;
export const OGYGIA_CLASS = 'og-api';

/** A span of the source, `[start, end)`. */
export type Range = readonly [number, number];

const IMPORT_RE =
	/\bimport\s+(?:type\s+)?(?:([\w$*{}\s,]+?)\s+from\s+)?(['"])([^'"\n]+)\2(\s*(?:with|assert)\s*\{([^}]*)\})?/dg;
const ATTR_KEY_RE = /(?:^|[,{]|\s)(?:(['"])([\w$-]+)\1|([\w$-]+))\s*:/dg;
const OGYGIA_MODULE_RE = /^(?:ogygia(?:\/.*)?|@ogygia\/.+)$/;
const SPECIFIER_RE = /(?:^|,)\s*(?:type\s+)?([\w$]+)(?:\s+as\s+([\w$]+))?/g;
const IDENT_RE = /^[A-Za-z_$][\w$]*$/;
const STANDARD_ATTRIBUTES: ReadonlySet<string> = new Set(['type']);

type Found = { ranges: Range[]; names: Set<string>; namespaces: Set<string> };

/** The local names an import clause binds: `X`, `{ a, b as c }`, `* as ns`. */
function bindings(clause: string): { names: string[]; namespaces: string[] } {
	const names: string[] = [];
	const namespaces: string[] = [];
	const ns = /\*\s+as\s+([\w$]+)/.exec(clause);
	if (ns) namespaces.push(ns[1]);
	const open = clause.indexOf('{');
	const head = (open === -1 ? clause : clause.slice(0, open)).replace(/\*\s+as\s+[\w$]+/, '');
	for (const part of head.split(',')) {
		const name = part.trim();
		if (IDENT_RE.test(name)) names.push(name);
	}
	if (open !== -1) {
		const list = clause.slice(open + 1, clause.indexOf('}', open));
		for (const m of list.matchAll(SPECIFIER_RE)) names.push(m[2] ?? m[1]);
	}
	return { names, namespaces };
}

/** Every place in `code` that is ogygia's API, found from the block's own imports. */
export function ogygia_ranges(code: string): Range[] {
	const found: Found = { ranges: [], names: new Set(), namespaces: new Set() };
	for (const m of code.matchAll(IMPORT_RE)) {
		const indices = m.indices!;
		const body = indices[5];
		if (body)
			for (const k of m[5].matchAll(ATTR_KEY_RE)) {
				const key = k[2] ?? k[3];
				if (STANDARD_ATTRIBUTES.has(key)) continue;
				const at = k.indices![2] ?? k.indices![3]!;
				found.ranges.push([body[0] + at[0], body[0] + at[1]]);
			}
		if (!OGYGIA_MODULE_RE.test(m[3])) continue;
		const spec = indices[3]!;
		found.ranges.push([spec[0] - 1, spec[1] + 1]);
		if (m[1] === undefined) continue;
		const { names, namespaces } = bindings(m[1]);
		for (const n of names) found.names.add(n);
		for (const n of namespaces) found.namespaces.add(n);
	}
	const all = [...found.names, ...found.namespaces];
	if (all.length) {
		const modules = [...found.ranges];
		const word = new RegExp(`(?<![\\w$.])(${all.map(escape).join('|')})(?![\\w$])`, 'g');
		for (const m of code.matchAll(word)) {
			const start = m.index;
			const end = start + m[1].length;
			if (modules.some(([a, b]) => a <= start && end <= b)) continue;
			found.ranges.push([start, end]);
			if (!found.namespaces.has(m[1])) continue;
			const member = /^\.([A-Za-z_$][\w$]*)/.exec(code.slice(end));
			if (member) found.ranges.push([end + 1, end + 1 + member[1].length]);
		}
	}
	return found.ranges.sort((a, b) => a[0] - b[0]);
}

function escape(name: string): string {
	return name.replace(/\$/g, '\\$');
}

/** Whether the text `[start, end)` lies inside one of `ranges`. */
export function inside(ranges: readonly Range[], start: number, end: number): boolean {
	for (const [a, b] of ranges) {
		if (a > start) return false;
		if (end <= b) return true;
	}
	return false;
}

const RANGES = Symbol('ogygia.names');

/** `token` cut at every range edge inside it, so a painted name is a token of its own (Shiki joins
 *  neighbours of one color, like `{ Region }`). */
function split(token: ThemedToken, ranges: readonly Range[]): ThemedToken[] {
	const start = token.offset;
	const end = start + token.content.length;
	const cuts = new Set<number>();
	for (const [a, b] of ranges) {
		if (a > start && a < end) cuts.add(a);
		if (b > start && b < end) cuts.add(b);
	}
	if (!cuts.size) return [token];
	const points = [start, ...[...cuts].sort((x, y) => x - y), end];
	const out: ThemedToken[] = [];
	for (let i = 0; i < points.length - 1; i++)
		out.push({
			...token,
			offset: points[i],
			content: token.content.slice(points[i] - start, points[i + 1] - start)
		});
	return out;
}

/** The transformer: list it after any that rewrite the code (`diff_markers`, `inline_markers`). */
export function ogygia_names(): ShikiTransformer {
	const color = `color:light-dark(${OGYGIA_GREEN.light}, ${OGYGIA_GREEN.dark});--shiki-light:${OGYGIA_GREEN.light};--shiki-dark:${OGYGIA_GREEN.dark}`;
	return {
		name: 'ogygia-docs:names',
		preprocess(code) {
			const ranges = ogygia_ranges(code);
			if (ranges.length) (this.meta as Record<symbol, unknown>)[RANGES] = ranges;
		},
		tokens(lines) {
			const ranges = (this.meta as Record<symbol, unknown>)[RANGES] as Range[] | undefined;
			if (!ranges) return;
			return lines.map((line) => line.flatMap((token) => split(token, ranges)));
		},
		span(hast, _line, _col, _line_el, token) {
			const ranges = (this.meta as Record<symbol, unknown>)[RANGES] as Range[] | undefined;
			if (!ranges) return;
			const text = token.content;
			const lead = text.length - text.trimStart().length;
			const trimmed = text.trim();
			if (!trimmed) return;
			const start = token.offset + lead;
			if (!inside(ranges, start, start + trimmed.length)) return;
			const style = String(hast.properties.style ?? '')
				.split(';')
				.filter((d) => d && !/^\s*(?:color|--shiki-light|--shiki-dark)\s*:/.test(d));
			hast.properties.style = [color, ...style].join(';');
			this.addClassToHast(hast, OGYGIA_CLASS);
		}
	};
}
