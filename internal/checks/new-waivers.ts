#!/usr/bin/env node
/**
 * A NEW WAIVER SAYS WHY. A line a change adds that silences a check must carry its reason on the
 * line, so the next reader can judge whether it still holds:
 *
 * - `// @ts-expect-error <reason>` (TypeScript keeps the text after the directive);
 * - `// svelte-ignore <code> -- <reason>` and `<!-- svelte-ignore <code> -- <reason> -->` (Svelte
 *   reads the codes up to the first one with no comma after it, so the reason is not read as one).
 *
 * oxlint's own directives already need ` -- <reason>` (`ogygia/structured-comments`). Old waivers
 * never fail this gate: only the lines the diff against the base adds, in any tracked .ts, .js,
 * .svelte or .svx file.
 *
 *   node internal/checks/new-waivers.ts                against the merge base with origin/main
 *   node internal/checks/new-waivers.ts --base <rev>   against that revision
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FILE_RE = /\.(ts|js|svelte|svx)$/;
const HUNK_RE = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/;
const TS_EXPECT_RE = /@ts-expect-error\b(.*)$/;
const SVELTE_IGNORE_RE = /svelte-ignore\b(.*)$/;
/** A reason after ` -- `: words, not the `-->` that closes an HTML comment. */
const REASON_RE = /\s--\s+[^\s>]/;

/** What is wrong with one line (null: it is no waiver, or its waiver says why). */
export function waiver_problem(line: string): string | null {
	const ts = TS_EXPECT_RE.exec(line);
	if (ts) {
		const reason = ts[1].replace(/\*\/.*$/, '').replace(/^\s*(--)?\s*/, '');
		return /\w/.test(reason)
			? null
			: '`@ts-expect-error` says why after it: `// @ts-expect-error <reason>`';
	}
	const ignore = SVELTE_IGNORE_RE.exec(line);
	if (ignore && !REASON_RE.test(ignore[1]))
		return '`svelte-ignore` says why after ` -- `: `// svelte-ignore <code> -- <reason>`';
	return null;
}

/** Each line a change adds since it left `base`, as `[file, line number, text]`. */
export function added_lines(root: string, base: string): Array<[string, number, string]> {
	const git = (args: string[]) =>
		execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 });
	const from = git(['merge-base', base, 'HEAD']).trim();
	const out: Array<[string, number, string]> = [];
	let file = '';
	let at = 0;
	for (const row of git(['diff', '-M', '-U0', '--no-color', from, 'HEAD']).split('\n')) {
		if (row.startsWith('+++ ')) {
			file = row.slice(4).replace(/^b\//, '');
			continue;
		}
		const hunk = HUNK_RE.exec(row);
		if (hunk) at = Number(hunk[1]);
		else if (row.startsWith('+') && FILE_RE.test(file)) out.push([file, at++, row.slice(1)]);
	}
	return out;
}

/** Every waiver a change adds without its reason, as `file:line: what to write`. */
export function new_waiver_problems(root: string, base: string): string[] {
	return added_lines(root, base)
		.filter(([file]) => !file.startsWith('internal/checks/new-waivers'))
		.flatMap(([file, line, text]) => {
			const problem = waiver_problem(text);
			return problem === null ? [] : [`${file}:${line}: ${problem}`];
		});
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const at = process.argv.indexOf('--base');
	const base =
		at === -1
			? execFileSync('git', ['merge-base', 'origin/main', 'HEAD'], {
					cwd: ROOT,
					encoding: 'utf8'
				}).trim()
			: process.argv[at + 1];
	const problems = new_waiver_problems(ROOT, base);
	for (const p of problems) console.error(p);
	if (problems.length > 0) {
		console.error(`\n${problems.length} new waiver(s) without a reason.`);
		process.exit(1);
	}
	console.log('every waiver the change adds says why');
}
