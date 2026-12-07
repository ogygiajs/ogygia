#!/usr/bin/env node
/**
 * THE AGENT DOCS NAME ONLY WHAT EXISTS. A doc an agent reads (AGENTS.md, CONTRIBUTING.md, the ogygia
 * skill, internal/notes) must not send it to a file, a test or a note that is gone:
 *
 * - every backticked repository path in those docs (`packages/core/src/rules.ts`, `apps/docs/`) is a
 *   tracked file or directory;
 * - every `Test: \`<file>\` › \`<name>\`` line names a file that holds that test name;
 * - every `internal/notes/<file>` that any tracked file mentions exists;
 * - no paragraph of the skill is written twice.
 *
 *   node internal/checks/doc-refs.ts       name each broken reference, failing when there is one
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** The docs an agent reads: their paths and `Test:` lines are checked. */
export const AGENT_DOC_RE: RegExp =
	/^(AGENTS\.md|CONTRIBUTING\.md|\.claude\/skills\/ogygia\/SKILL\.md|internal\/notes\/.+\.md)$/;
/** The docs whose paragraphs must each be written once. */
export const NO_REPEAT_DOCS: ReadonlySet<string> = new Set(['.claude/skills/ogygia/SKILL.md']);
const TICKED_RE = /`([^`\n]+)`/g;
const TEST_LINE_RE = /Test: `([^`]+)` › `([^`]+)`/g;
const NOTE_REF_RE = /internal\/notes\/[A-Za-z0-9_\-/]*[A-Za-z0-9_-]\.md/g;
/** Placeholders and patterns, not paths: `packages/<name>/src`, `bench/*.bench.ts`, `e2e/{a,b}`. */
const NOT_A_PATH_RE = /[<>*{}…$ ]|\.\.\./;

/** The repository a check reads: its tracked files and their text. */
export interface Repo {
	readonly files: readonly string[];
	read(file: string): string;
}

/** The repository at `root`, as git tracks it. */
export function git_repo(root: string = ROOT): Repo {
	const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' })
		.split('\0')
		.filter(Boolean);
	return { files, read: (file) => readFileSync(path.join(root, file), 'utf8') };
}

/** A backticked token as a repository path to check, or null when it is not one. */
export function as_path(token: string, top: ReadonlySet<string>): string | null {
	let p = token.trim().replace(/[:#].*$/, '');
	p = p.split(' > ')[0].split(' › ')[0].replace(/^\.\//, '');
	if (!p || NOT_A_PATH_RE.test(p) || p.startsWith('/') || p.includes('://')) return null;
	const first = p.split('/')[0];
	if (!p.includes('/')) return top.has(p) && /\.[a-z]+$/.test(p) ? p : null;
	return top.has(first) ? p.replace(/\/$/, '') : null;
}

/** Does `text` hold each part, in order (a name the doc elides with `…`)? */
function holds_in_order(text: string, parts: readonly string[]): boolean {
	let at = 0;
	for (const part of parts.map((p) => p.trim()).filter(Boolean)) {
		at = text.indexOf(part, at);
		if (at === -1) return false;
		at += part.length;
	}
	return true;
}

/** Every broken reference in `repo`, as `file:line: what is wrong`. */
export function check_doc_refs(repo: Repo): string[] {
	const tracked = new Set(repo.files);
	const dirs = new Set<string>();
	const top = new Set<string>();
	for (const f of repo.files) {
		const parts = f.split('/');
		top.add(parts[0]);
		for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/'));
	}
	const exists = (p: string) => tracked.has(p) || dirs.has(p);
	const problems: string[] = [];
	const line_of = (text: string, index: number) => text.slice(0, index).split('\n').length;

	for (const doc of repo.files.filter((f) => AGENT_DOC_RE.test(f))) {
		const text = repo.read(doc);
		for (const m of text.matchAll(TICKED_RE)) {
			const p = as_path(m[1], top);
			if (p !== null && !exists(p))
				problems.push(`${doc}:${line_of(text, m.index)}: \`${p}\` does not exist`);
		}
		const flat = text.replace(/\s*\n\s*/g, ' ');
		for (const m of flat.matchAll(TEST_LINE_RE)) {
			const [, file, name] = m;
			const at = `${doc}: Test: \`${file}\``;
			if (!tracked.has(file)) problems.push(`${at} does not exist`);
			else if (!holds_in_order(repo.read(file).replace(/\s+/g, ' '), name.split('…')))
				problems.push(`${at} holds no test \`${name}\``);
		}
		if (NO_REPEAT_DOCS.has(doc)) {
			const seen = new Map<string, number>();
			let offset = 0;
			let fenced = false;
			for (const para of text.split('\n')) {
				const key = para.trim();
				if (key.startsWith('```')) fenced = !fenced;
				if (!fenced && key.length >= 40 && !key.startsWith('```') && !key.startsWith('|')) {
					const first = seen.get(key);
					if (first !== undefined)
						problems.push(`${doc}:${line_of(text, offset)}: repeats line ${first} word for word`);
					else seen.set(key, line_of(text, offset));
				}
				offset += para.length + 1;
			}
		}
	}

	for (const file of repo.files) {
		if (file.startsWith('internal/checks/doc-refs')) continue;
		if (file.endsWith('CHANGELOG.md') || !/\.(ts|js|svelte|md|svx|json|yml|yaml)$/.test(file))
			continue;
		const text = repo.read(file);
		if (!text.includes('internal/notes/')) continue;
		for (const m of text.matchAll(NOTE_REF_RE))
			if (!tracked.has(m[0]))
				problems.push(`${file}:${line_of(text, m.index)}: \`${m[0]}\` does not exist`);
	}
	return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const problems = check_doc_refs(git_repo());
	for (const p of problems) console.error(p);
	if (problems.length > 0) {
		console.error(`\n${problems.length} reference(s) in the agent docs name nothing that exists.`);
		process.exit(1);
	}
	console.log('agent docs: every path, test and note they name exists');
}
