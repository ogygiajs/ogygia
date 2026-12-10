import type { Plugin } from 'vite';
import type { MarkdownExtension, WrittenLines } from '@ogygia/compiler/vite';
import { cache } from '@ogygia/machine';
import { fnv1a32 } from '@ogygia/core/plugin/utils';

/** Where a line was written: its line in the file, and its place among the lines a transform wrote
 *  in place of that one (0 for a line the file has as it is). */
export type Key = readonly [line: number, within: number];

const MAX_PAGES = 512;
const NONE: Key = [0, 0];

/**
 * A page's text built again from pieces of an input text, keeping where each line of it was
 * written: a copied line keeps its input line's place, a line written in place of input text takes
 * that text's line, in order, and markup put around the pieces takes the place of the line before
 * it.
 */
export class Rewrite {
	readonly #input: string;
	readonly #input_keys: readonly Key[] | null;
	readonly #starts: number[] = [0];
	#out = '';
	readonly #keys: Key[] = [];
	#open = false;

	/** `keys` is where each line of `input` was written, or null for an input as the file has it. */
	constructor(input: string, keys: readonly Key[] | null) {
		this.#input = input;
		this.#input_keys = keys;
		for (let i = input.indexOf('\n'); i !== -1; i = input.indexOf('\n', i + 1))
			this.#starts.push(i + 1);
	}

	#line_of(offset: number): number {
		let lo = 0;
		let hi = this.#starts.length;
		while (lo + 1 < hi) {
			const mid = (lo + hi) >>> 1;
			if (this.#starts[mid]! <= offset) lo = mid;
			else hi = mid;
		}
		return lo;
	}

	#key_of(offset: number): Key {
		const line = this.#line_of(offset);
		return this.#input_keys ? (this.#input_keys[line] ?? NONE) : [line + 1, 0];
	}

	#append(text: string, key_at: (i: number) => Key): void {
		let i = 0;
		while (i < text.length) {
			if (!this.#open) {
				this.#keys.push(key_at(i));
				this.#open = true;
			}
			const nl = text.indexOf('\n', i);
			if (nl === -1) {
				this.#out += text.slice(i);
				return;
			}
			this.#out += text.slice(i, nl + 1);
			this.#open = false;
			i = nl + 1;
		}
	}

	/** Input text from `start` to `end`, as it is. */
	copy(start: number, end: number): void {
		this.#append(this.#input.slice(start, end), (i) => this.#key_of(start + i));
	}

	/** Markup around the pieces: its lines take the place of the line before them. */
	insert(text: string): void {
		const before = this.#keys[this.#keys.length - 1] ?? NONE;
		this.#append(text, () => before);
	}

	/** Text written in place of the input at `at`: each of its lines sorts after the one before. */
	generate(text: string, at: number): void {
		const [line, within] = this.#key_of(at);
		let n = within;
		this.#append(text, () => [line, ++n]);
	}

	get text(): string {
		return this.#out;
	}

	get keys(): readonly Key[] {
		return this.#keys;
	}
}

function digest(keys: readonly Key[]): string {
	return fnv1a32(keys.map(([line, within]) => `${line}.${within}`).join(',')).toString(36);
}

const QUERY_G = /\?.*$/;

/**
 * Where the lines of the docs pages the docs transforms rewrote were written, by page (its file,
 * without a query) and for the text kept: each transform starts from what the one before it kept,
 * and `plugin()` offers the last text's lines to content's markdown compile.
 */
export class WrittenPages {
	readonly #pages = cache<string, { text: string; keys: readonly Key[] }>({
		name: 'docs written lines',
		max: MAX_PAGES
	});

	#kept(page: string, text: string): readonly Key[] | null {
		const kept = this.#pages.get(page.replace(QUERY_G, ''));
		return kept?.text === text ? kept.keys : null;
	}

	/** A rewrite of `page`'s `text` (`input` once its line ends are `\n`), from where `text` was
	 *  written. */
	rewrite(page: string, text: string, input: string = text): Rewrite {
		return new Rewrite(input, this.#kept(page, text));
	}

	/** The rewritten text of `page`, its lines kept for the next transform and the compile. */
	keep(page: string, rewrite: Rewrite): string {
		this.#pages.set(page.replace(QUERY_G, ''), { text: rewrite.text, keys: rewrite.keys });
		return rewrite.text;
	}

	/** Where the lines of `page`'s `source` were written, or null for a page no docs transform
	 *  rewrote to that text. */
	lines(page: string, source: string): WrittenLines | null {
		const keys = this.#kept(page, source);
		if (keys === null) return null;
		return {
			key: digest(keys),
			at: (line) => keys[line - 1] ?? keys[keys.length - 1] ?? NONE
		};
	}

	/** The Vite plugin that offers the lines to content: list it after the transforms that rewrite. */
	plugin(): Plugin {
		const extension: MarkdownExtension = {
			name: 'docs-written-lines',
			cache_key: () => '',
			written: (source, filename) => this.lines(filename, source)
		};
		return { name: 'docs-written-lines', api: { ogygiaMarkdown: extension } };
	}
}
