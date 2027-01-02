// SHORT CHANGESETS. Each `.changeset/*.md` is one user-visible change, said in one plain sentence
// of at most 40 words. Details (limits, codes, edge cases) belong in the error page or the docs.
//
//   node internal/checks/changeset-length.ts          name each file over the limit, failing when there is one
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const MAX_SENTENCES = 1;
const MAX_WORDS = 40;
const FRONTMATTER = /^---\n[\s\S]*?\n---(?:\n|$)/;
const FENCE_OPEN = /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})/;
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
const CODE_SPAN = /`[^`\n]*`/g;
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s+/;
const SENTENCE_BREAK = /[.!?]+["')\]]*(?=\s+[A-Z"'([])/g;
const ABBREVIATION_END = /(?:e\.g|i\.e)\.$/i;

function strip_fences(text: string): string {
	const out: string[] = [];
	let fence: string | null = null;
	for (const line of text.split('\n')) {
		if (fence !== null) {
			const close = FENCE_CLOSE.exec(line);
			if (close && close[1]![0] === fence[0] && close[1]!.length >= fence.length) fence = null;
			continue;
		}
		const open = FENCE_OPEN.exec(line);
		if (open) {
			fence = open[1]!;
			out.push('');
			continue;
		}
		out.push(line);
	}
	return out.join('\n');
}

function sentence_breaks(unit: string): number {
	let count = 0;
	for (const match of unit.matchAll(SENTENCE_BREAK)) {
		if (ABBREVIATION_END.test(unit.slice(0, match.index + 1))) continue;
		count++;
	}
	return count;
}

/** The body of a changeset file (its text after the frontmatter): how many sentences and words. */
export function measure(text: string): { sentences: number; words: number } {
	const body = strip_fences(text.replace(/\r\n?/g, '\n').replace(FRONTMATTER, '')).trim();
	const plain = body.replace(CODE_SPAN, 'Code');
	const units: string[] = [];
	for (const paragraph of plain.split(/\n\s*\n/)) {
		let prose: string[] = [];
		for (const line of paragraph.split('\n')) {
			if (LIST_ITEM.test(line)) {
				if (prose.length > 0) units.push(prose.join(' '));
				prose = [];
				units.push(line.replace(LIST_ITEM, ''));
			} else if (line.trim() !== '') prose.push(line.trim());
		}
		if (prose.length > 0) units.push(prose.join(' '));
	}
	const sentences = units.reduce((sum, unit) => sum + 1 + sentence_breaks(unit), 0);
	const words = units.reduce((sum, unit) => sum + unit.split(/\s+/).filter(Boolean).length, 0);
	return { sentences, words };
}

/** Each changeset in `dir` over the limit, as `file: <counts> (<limit>)`. */
export function changeset_problems(dir: string = path.join(ROOT, '.changeset')): string[] {
	const problems: string[] = [];
	for (const name of readdirSync(dir).sort()) {
		if (!name.endsWith('.md') || name === 'README.md') continue;
		const { sentences, words } = measure(readFileSync(path.join(dir, name), 'utf8'));
		if (sentences <= MAX_SENTENCES && words <= MAX_WORDS) continue;
		problems.push(
			`${name}: ${sentences} sentence${sentences === 1 ? '' : 's'}, ${words} words (at most ${MAX_SENTENCES} sentence and ${MAX_WORDS} words)`
		);
	}
	return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const problems = changeset_problems();
	for (const problem of problems) console.error(`.changeset/${problem}`);
	if (problems.length > 0) {
		console.error(
			`${problems.length} changeset(s) too long: one file per change, one plain sentence of at most ${MAX_WORDS} words; details go in the error page or the docs.`
		);
		process.exit(1);
	}
	console.log('every changeset is one sentence of at most 40 words');
}
