/**
 * THE MODULE MAP: for each server chunk, which source module's code sits at which lines — written
 * once per server build, beside the chunks (`ogygia-modules.json`), so it travels with them to
 * whatever host runs the build. A build without sourcemaps (the normal one) leaves the profiler
 * only chunk names; with this it still tells its own code, ogygia's runtime and a bundled package's
 * from the app's (profiler/module-map.ts reads it).
 */
import fs from 'node:fs';
import path from 'node:path';

export const MODULE_MAP_FILE = 'ogygia-modules.json';

/** chunk file (relative to the output dir) → [first line, last line, module id relative to root] */
export type ModuleMap = { v: 1; chunks: Record<string, [number, number, string][]> };

type ChunkLike = {
	type?: string;
	fileName?: string;
	code?: string;
	modules?: Record<string, { code?: string | null }>;
};

function count_lines(s: string, from: number, to: number): number {
	let n = 0;
	for (let i = from; i < to; i++) if (s.charCodeAt(i) === 10) n++;
	return n;
}

const WINDOW_SLACK = 4096;
const FALLBACK_SCANS = 32;

class ChunkText {
	readonly code: string;
	readonly #newlines: number[] = [];
	#budget: number;

	constructor(code: string) {
		this.code = code;
		for (let i = 0; i < code.length; i++) if (code.charCodeAt(i) === 10) this.#newlines.push(i);
		this.#budget = FALLBACK_SCANS * code.length;
	}

	newlines_before(offset: number): number {
		let lo = 0;
		let hi = this.#newlines.length;
		while (lo < hi) {
			const mid = (lo + hi) >> 1;
			if (this.#newlines[mid]! < offset) lo = mid + 1;
			else hi = mid;
		}
		return lo;
	}

	search(needle: string, from: number): number | null {
		const cost = this.code.length - from;
		if (cost > this.#budget) return null;
		this.#budget -= cost;
		return this.code.indexOf(needle, from);
	}
}

class Window {
	readonly #from: number;
	readonly #cursor: number;
	readonly #text: string;

	constructor(chunk: ChunkText, cursor: number, ahead: number) {
		this.#from = Math.max(0, cursor - WINDOW_SLACK);
		this.#cursor = cursor;
		this.#text = chunk.code.slice(this.#from, Math.min(chunk.code.length, cursor + ahead));
	}

	find(needle: string): number {
		const ahead = this.#text.indexOf(needle, this.#cursor - this.#from);
		if (ahead !== -1) return this.#from + ahead;
		const behind = this.#text.indexOf(needle);
		return behind === -1 ? -1 : this.#from + behind;
	}
}

const dropped_line = (t: string) =>
	t.startsWith('import ') || (t.startsWith('export ') && t.includes(' from '));

function solid_lines(lines: string[]): { i: number; text: string }[] {
	const out: { i: number; text: string }[] = [];
	for (let i = 0; i < lines.length && i < 80; i++) {
		const l = lines[i]!.trim();
		if (
			l.length < 24 ||
			dropped_line(l) ||
			l.startsWith('//') ||
			l.startsWith('/*') ||
			l.startsWith('*')
		)
			continue;
		out.push({ i, text: l });
	}
	return out;
}

function back_from_anchor(
	chunk: string,
	lines: string[],
	i: number,
	at: number
): { at: number; dropped: number } {
	let start = chunk.lastIndexOf('\n', at - 1) + 1;
	let kept = 0;
	let dropped = 0;
	for (let j = 0; j < i; j++) {
		if (dropped_line(lines[j]!.trim())) dropped++;
		else kept++;
	}
	for (let k = 0; k < kept && start > 0; k++) start = chunk.lastIndexOf('\n', start - 2) + 1;
	for (let j = i + 1; j < lines.length; j++) if (dropped_line(lines[j]!.trim())) dropped++;
	return { at: start, dropped };
}

function locate(
	chunk: ChunkText,
	code: string,
	cursor: number
): { at: number; dropped: number } | undefined | 'budget' {
	const head = code.slice(0, Math.min(code.length, 120));
	const near = new Window(chunk, cursor, 2 * code.length + WINDOW_SLACK);
	let at = near.find(head);
	if (at !== -1) return { at, dropped: 0 };
	const lines = code.split('\n');
	const solid = solid_lines(lines);
	for (const { i, text } of solid) {
		at = near.find(text);
		if (at !== -1) return back_from_anchor(chunk.code, lines, i, at);
	}
	const anywhere = (needle: string): number | null => {
		const ahead = chunk.search(needle, cursor);
		if (ahead === null || ahead !== -1) return ahead;
		return chunk.search(needle, 0);
	};
	const by_head = anywhere(head);
	if (by_head === null) return 'budget';
	if (by_head !== -1) return { at: by_head, dropped: 0 };
	for (const { i, text } of solid) {
		const found = anywhere(text);
		if (found === null) return 'budget';
		if (found !== -1) return back_from_anchor(chunk.code, lines, i, found);
	}
	return undefined;
}

/** a module id as the map keeps it: relative to the root, a package from its `node_modules/` */
function clean_id(id: string, root: string): string {
	const q = id.indexOf('?');
	const clean = (q === -1 ? id : id.slice(0, q)).replace(/^\0/, '');
	const rel = path.isAbsolute(clean) ? path.relative(root, clean).split(path.sep).join('/') : clean;
	const nm = rel.lastIndexOf('node_modules/');
	return nm === -1 ? rel : rel.slice(nm);
}

/** THE BUNDLER'S OWN MARKERS: rolldown writes `//#region <module>` … `//#endregion` around each
 *  module's code — exact lines, no guessing. Undefined when the chunk has none (another bundler) */
function by_regions(code: string, root: string): [number, number, string][] | undefined {
	if (!code.includes('\n//#region ') && !code.startsWith('//#region ')) return undefined;
	const out: [number, number, string][] = [];
	let line = 1;
	// a STACK: the app's own folding comments (`//#region Helpers`) survive bundling inside a module,
	// and only a marker naming a module (a path, or a virtual id) is the bundler's
	const open: { start: number; id: string; module: boolean }[] = [];
	const names_module = (id: string) =>
		id.includes('/') || id.includes('\\') || id.includes(':') || /\.[a-z]+$/i.test(id);
	for (let i = 0; i <= code.length;) {
		const nl = code.indexOf('\n', i);
		const end = nl === -1 ? code.length : nl;
		if (code.startsWith('//#region ', i)) {
			const id = code.slice(i + 10, end).trim();
			open.push({ start: line + 1, id, module: names_module(id) });
		} else if (code.startsWith('//#endregion', i) && open.length) {
			const top = open.pop()!;
			if (top.module) {
				// (the marker path is relative to the root, or climbs out of it into a package)
				let id = top.id;
				while (id.startsWith('../')) id = id.slice(3);
				if (line - 1 >= top.start) out.push([top.start, line - 1, clean_id(id, root)]);
			}
		}
		if (nl === -1) break;
		i = nl + 1;
		line++;
	}
	return out.length ? out : undefined;
}

/** The module map of a bundle's chunks, and the modules it left out unplaced (by id). */
export interface ModuleMapResult {
	map: ModuleMap;
	left_out: string[];
}

export function build_module_map(bundle: Record<string, unknown>, root: string): ModuleMapResult {
	const chunks: ModuleMap['chunks'] = {};
	const left_out: string[] = [];
	for (const item of Object.values(bundle)) {
		const c = item as ChunkLike;
		if (c.type !== 'chunk' || !c.fileName || !c.code || !c.modules) continue;
		const marked = by_regions(c.code, root);
		if (marked) {
			chunks[c.fileName] = marked;
			continue;
		}
		const out: [number, number, string][] = [];
		const chunk = new ChunkText(c.code);
		let cursor = 0;
		let line = 1;
		for (const [id, m] of Object.entries(c.modules)) {
			if (!m.code) continue;
			const found = locate(chunk, m.code, cursor);
			if (found === 'budget') {
				left_out.push(clean_id(id, root));
				continue;
			}
			if (!found) continue;
			const { at, dropped } = found;
			const start =
				at >= cursor
					? line + chunk.newlines_before(at) - chunk.newlines_before(cursor)
					: 1 + chunk.newlines_before(at);
			// its lines in the chunk: its own, less the imports the bundler dropped
			const span = Math.max(1, count_lines(m.code, 0, m.code.length) - dropped);
			// its last line (a module ending in a newline stops on the line before the next begins)
			const end = start + span - (m.code.endsWith('\n') ? 1 : 0);
			out.push([start, end, clean_id(id, root)]);
			if (at >= cursor) {
				// the line the cursor lands on: just past the module's last newline
				line = start + span;
				let p = at;
				for (let k = 0; k < span && p !== -1; k++) {
					const nl: number = c.code.indexOf('\n', p);
					p = nl === -1 ? -1 : nl + 1;
				}
				cursor = p === -1 ? c.code.length : p;
			}
		}
		// a module's own code can carry a line more than it takes in the chunk (a trailing newline the
		// chunk drops): it ends where the next begins
		out.sort((x, y) => x[0] - y[0]);
		for (let i = 0; i + 1 < out.length; i++)
			if (out[i][1] >= out[i + 1][0]) out[i][1] = out[i + 1][0] - 1;
		if (out.length) chunks[c.fileName] = out;
	}
	return { map: { v: 1, chunks }, left_out };
}

/** The bundle's module map, written beside its chunks (when it maps any), and returned with the
 *  modules it left out. */
export function write_module_map(
	dir: string,
	bundle: Record<string, unknown>,
	root: string
): ModuleMapResult {
	const made = build_module_map(bundle, root);
	if (Object.keys(made.map.chunks).length)
		fs.writeFileSync(path.join(dir, MODULE_MAP_FILE), JSON.stringify(made.map));
	return made;
}
