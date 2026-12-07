#!/usr/bin/env node
/**
 * A NEW WAIVER SAYS WHY. A comment a change adds that silences a check must carry its reason, so
 * the next reader can judge whether it still holds:
 *
 * - `// @ts-expect-error <reason>`, `// @ts-ignore <reason>`, `// @ts-nocheck <reason>` (TypeScript
 *   keeps the text after the directive);
 * - `// svelte-ignore <code> -- <reason>` and `<!-- svelte-ignore <code> -- <reason> -->` (Svelte
 *   reads the codes up to the first one with no comma after it, so the reason is not read as one);
 * - `// oxlint-disable-next-line <rule> -- <reason>`, and every other `oxlint-disable*` or
 *   `eslint-disable*` directive. `ogygia/structured-comments` asks the same only in some folders;
 *   this gate asks it of every file.
 *
 * It reads comments, not lines: the file is parsed (oxc for TS and JS, Svelte's parser for
 * `.svelte`, the markup and scripts of `.svx`), so a string or a test name that only mentions a
 * directive is not a waiver. A file that does not parse fails. Old waivers never fail: only a
 * comment that starts on a line the diff against the base adds, in a tracked TS, JS, `.svelte` or
 * `.svx` file.
 *
 *   node internal/checks/new-waivers.ts                against the merge base with origin/main
 *   node internal/checks/new-waivers.ts --base <rev>   against that revision
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSync } from 'rolldown/utils';
import { parse as parse_svelte } from 'svelte/compiler';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FILE_RE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|svelte|svx)$/;
const HUNK_RE = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/;
const TS_DIRECTIVE_RE = /^\s*\*?\s*(@ts-(?:expect-error|ignore|nocheck))\b(.*)$/s;
const SVELTE_IGNORE_RE = /^\s*svelte-ignore\b(.*)$/s;
const LINT_DIRECTIVE_RE = /^\s*((?:oxlint|eslint)-disable(?:-next-line|-line)?)\b(.*)$/s;
/** A reason after ` -- `: a word, not the `-` of a bare ` -- -`. */
const REASON_RE = /\s--\s+[^\n]*\w/;

/** One comment in a file: its text between the comment marks, and the line it starts on. */
export interface Comment {
	readonly text: string;
	readonly line: number;
}

/** What is wrong with one comment's text (null: it is no waiver, or its waiver says why). */
export function waiver_problem(comment: string): string | null {
	const ts = TS_DIRECTIVE_RE.exec(comment);
	if (ts) {
		const reason = ts[2].replace(/^\s*(--)?\s*/, '');
		return /\w/.test(reason) ? null : `\`${ts[1]}\` says why after it: \`// ${ts[1]} <reason>\``;
	}
	const ignore = SVELTE_IGNORE_RE.exec(comment);
	if (ignore && !REASON_RE.test(ignore[1]))
		return '`svelte-ignore` says why after ` -- `: `// svelte-ignore <code> -- <reason>`';
	const lint = LINT_DIRECTIVE_RE.exec(comment);
	if (lint && !REASON_RE.test(lint[2]))
		return `\`${lint[1]}\` says why after \` -- \`: \`// ${lint[1]} <rule> -- <reason>\``;
	return null;
}

const line_at = (text: string, index: number): number => text.slice(0, index).split('\n').length;

/** Every comment in a TS or JS source, `offset` characters into a larger file. */
function script_comments(file: string, source: string, whole: string, offset: number): Comment[] {
	const lang = /\.(ts|tsx|mts|cts|svelte|svx)$/.test(file) ? 'ts' : 'js';
	const result = parseSync(`${file}.${lang}`, source, { lang });
	if (result.errors.length > 0)
		throw new Error(`does not parse: ${result.errors[0].message ?? 'a syntax error'}`);
	return result.comments.map((c) => ({ text: c.value, line: line_at(whole, offset + c.start) }));
}

/** Every `Comment` node in a Svelte markup tree. */
function markup_comments(node: unknown, out: Array<{ data: string; start: number }>): void {
	if (Array.isArray(node)) for (const child of node) markup_comments(child, out);
	else if (node && typeof node === 'object') {
		const n = node as { type?: string; data?: string; start?: number };
		if (n.type === 'Comment' && typeof n.data === 'string' && typeof n.start === 'number')
			out.push({ data: n.data, start: n.start });
		for (const [key, value] of Object.entries(node))
			if (key !== 'parent' && typeof value === 'object') markup_comments(value, out);
	}
}

/** `text` with each code fence and code span blanked to spaces: prose about a directive in a
 *  `.svx` page is not one. */
function blank_code(text: string): string {
	const blank = (m: string) => m.replace(/[^\n]/g, ' ');
	return text.replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, blank).replace(/`[^`\n]+`/g, blank);
}

/** Every comment in one file, by the parser its kind needs. Throws when the file does not parse. */
export function comments_of(file: string, text: string): Comment[] {
	if (file.endsWith('.svelte')) {
		const ast = parse_svelte(text, { modern: true }) as unknown as {
			comments: Array<{ value: string; start: number }>;
			fragment: unknown;
		};
		const marks: Array<{ data: string; start: number }> = [];
		markup_comments(ast.fragment, marks);
		return [
			...ast.comments.map((c) => ({ text: c.value, line: line_at(text, c.start) })),
			...marks.map((c) => ({ text: c.data, line: line_at(text, c.start) }))
		];
	}
	if (file.endsWith('.svx')) {
		const page = blank_code(text);
		const out: Comment[] = [];
		const scripts: Array<[number, number]> = [];
		for (const m of page.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)) {
			const start = m.index + m[0].indexOf('>') + 1;
			scripts.push([m.index, m.index + m[0].length]);
			out.push(...script_comments(file, text.slice(start, start + m[1].length), text, start));
		}
		for (const m of page.matchAll(/<!--([\s\S]*?)-->/g))
			if (!scripts.some(([from, to]) => m.index >= from && m.index < to))
				out.push({ text: m[1], line: line_at(text, m.index) });
		return out;
	}
	return script_comments(file, text, text, 0);
}

const git = (root: string, args: string[]): string =>
	execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 });

/** Each file a change touches since it left `base`, with the lines it adds (1-based, at HEAD). */
export function added_lines(root: string, base: string): Map<string, Set<number>> {
	const from = git(root, ['merge-base', base, 'HEAD']).trim();
	const out = new Map<string, Set<number>>();
	let file = '';
	for (const row of git(root, ['diff', '-M', '-U0', '--no-color', from, 'HEAD']).split('\n')) {
		if (row.startsWith('+++ ')) {
			file = row.slice(4).replace(/^b\//, '');
			continue;
		}
		const hunk = HUNK_RE.exec(row);
		if (!hunk || !FILE_RE.test(file)) continue;
		const start = Number(hunk[1]);
		const count = hunk[2] === undefined ? 1 : Number(hunk[2]);
		let lines = out.get(file);
		if (!lines) out.set(file, (lines = new Set()));
		for (let i = 0; i < count; i++) lines.add(start + i);
	}
	return out;
}

/** Every waiver a change adds without its reason, as `file:line: what to write`. */
export function new_waiver_problems(root: string, base: string): string[] {
	const problems: string[] = [];
	for (const [file, lines] of added_lines(root, base)) {
		if (lines.size === 0) continue;
		let comments: Comment[];
		try {
			comments = comments_of(file, git(root, ['show', `HEAD:${file}`]));
		} catch (error) {
			problems.push(`${file}: ${(error as Error).message}, so its waivers cannot be read`);
			continue;
		}
		for (const comment of comments) {
			if (!lines.has(comment.line)) continue;
			const problem = waiver_problem(comment.text);
			if (problem !== null) problems.push(`${file}:${comment.line}: ${problem}`);
		}
	}
	return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const at = process.argv.indexOf('--base');
	const base =
		at === -1 ? git(ROOT, ['merge-base', 'origin/main', 'HEAD']).trim() : process.argv[at + 1];
	const problems = new_waiver_problems(ROOT, base);
	for (const p of problems) console.error(p);
	if (problems.length > 0) {
		console.error(`\n${problems.length} new waiver(s) without a reason.`);
		process.exit(1);
	}
	console.log('every waiver the change adds says why');
}
