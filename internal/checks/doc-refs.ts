#!/usr/bin/env node
/**
 * THE AGENT DOCS NAME ONLY WHAT EXISTS. A doc an agent reads (AGENTS.md, CONTRIBUTING.md, the ogygia
 * skill, internal/notes, and each README those name) must not send it to a file, a section, a test
 * or a note that is gone:
 *
 * - every backticked repository path in those docs (`packages/core/src/rules.ts`, `apps/docs/`,
 *   `../notes/x.md` from the doc's own folder) is a tracked file or directory;
 * - every markdown link in them to a repository path resolves, and its `#anchor` is a heading there;
 * - every `Test: \`<file>\` › \`<name>\`` line names a file that holds that test name;
 * - every `internal/notes/<file>` that any tracked file mentions exists;
 * - every section any tracked file cites in a markdown file is a heading there: `<note>.md §4`,
 *   `<note>.md "Heading"` (or `, "Heading"`), `<note>.md#anchor`, `<note>.md, Rung 2`;
 * - every line a formal promise (`internal/formal/promises/*.tla`) quotes is still
 *   in the docs it may quote: the machine README, AGENTS.md, the notes (not FORMAL.md, which
 *   retells the promises), the public docs, the packages' changelogs, the JSDoc of their source
 *   and the words of their messages (each code's `/e` page);
 * - no paragraph of the skill is written twice.
 *
 * A path git ignores (build output: `dist/`, a results file) is not checked. Finding no agent doc,
 * or no promise, fails: the check would pass over nothing.
 *
 *   node internal/checks/doc-refs.ts       name each broken reference, failing when there is one
 */
import { execFileSync, spawnSync } from 'node:child_process';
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
const LINK_RE = /\[[^\]\n]*\]\(([^)\s]+)\)/g;
/** A section cited in a markdown file: `x.md §4`, `x.md "Heading"`, `x.md, Rung 2`, `x.md#anchor`. */
const CITE_RE =
	/([\w./-]*[\w-]\.md)`?(?:\]\([^)\s]*\))?(?:#([\w-]+)|\)?,?\s+(?:§\s?(\d+)|"([^"\n]{3,80})"|“([^”\n]{3,80})”|Rung\s+(\d+)))/g;
const PROMISE_RE = /^internal\/formal\/promises\/[^/]+\.tla$/;
const QUOTED_SOURCE_RE =
	/^(AGENTS\.md|packages\/machine\/README\.md|packages\/[^/]+\/src\/.+\.ts|packages\/[^/]+\/CHANGELOG\.md|internal\/notes\/(?!FORMAL\.md$).+\.md|apps\/docs\/src\/content\/.+\.svx)$/;
const QUOTED_TS_RE = /\/\*\*[\s\S]*?\*\//g;
const QUOTED_MESSAGE_TS_RE = /\/\*\*[\s\S]*?\*\/|prose`((?:[^`\\]|\\.)*)`/g;
const quotable = (file: string, text: string): string =>
	file.endsWith('.ts')
		? [
				...text.matchAll(
					/\/src\/messages\/[^/]+\.ts$/.test(file) ? QUOTED_MESSAGE_TS_RE : QUOTED_TS_RE
				)
			]
				.map((m) => (m[1] ?? m[0]).replace(/\\`/g, '`'))
				.join('\n')
		: text;
/** Placeholders and patterns, not paths: `packages/<name>/src`, `bench/*.bench.ts`, `e2e/{a,b}`. */
const NOT_A_PATH_RE = /[<>*{}…$ ]|\.\.\./;

/** The repository a check reads: its tracked files and their text. */
export interface Repo {
	readonly files: readonly string[];
	read(file: string): string;
	/** Which of `paths` git ignores (build output); none when left out. */
	ignored?(paths: readonly string[]): ReadonlySet<string>;
}

/** The repository at `root`, as git tracks it. */
export function git_repo(root: string = ROOT): Repo {
	const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' })
		.split('\0')
		.filter(Boolean);
	return {
		files,
		read: (file) => readFileSync(path.join(root, file), 'utf8'),
		ignored: (paths) => {
			if (paths.length === 0) return new Set();
			const run = spawnSync('git', ['check-ignore', '--no-index', '--stdin'], {
				cwd: root,
				encoding: 'utf8',
				input: paths.join('\n')
			});
			return new Set(run.stdout.split('\n').filter(Boolean));
		}
	};
}

/** The headings of a markdown text: each one's words, and its GitHub anchor. */
export function headings(text: string): Array<{ title: string; anchor: string }> {
	const seen = new Map<string, number>();
	const out: Array<{ title: string; anchor: string }> = [];
	let fenced = false;
	for (const line of text.split('\n')) {
		if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
		const m = fenced ? null : /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
		if (!m) continue;
		const title = m[1].replace(/`/g, '');
		const base = title
			.toLowerCase()
			.replace(/[^\p{L}\p{N}\s_-]/gu, '')
			.replace(/\s/g, '-');
		const n = seen.get(base) ?? 0;
		seen.set(base, n + 1);
		out.push({ title, anchor: n === 0 ? base : `${base}-${n}` });
	}
	return out;
}

/** Does `text` have the section a citation names? */
export function has_section(
	text: string,
	cite: { anchor?: string; number?: string; title?: string; rung?: string }
): boolean {
	const hs = headings(text);
	const plain = (t: string) => t.toLowerCase().replace(/\s+/g, ' ').trim();
	if (cite.anchor !== undefined) return hs.some((h) => h.anchor === cite.anchor);
	if (cite.number !== undefined)
		return hs.some((h) => new RegExp(`^§?\\s?${cite.number}(\\.|\\s|$)`).test(h.title));
	if (cite.rung !== undefined)
		return hs.some((h) => new RegExp(`\\bRung ${cite.rung}\\b`).test(h.title));
	const want = plain(cite.title!);
	return hs.some((h) => {
		const t = plain(h.title).replace(/^§?\d+(\.\d+)*\.?\s+/, '');
		return t === want || t.startsWith(want) || plain(h.title).startsWith(want);
	});
}

/** A text as one line of plain words: comment marks, emphasis and code ticks gone. */
const plain_words = (text: string): string =>
	text
		.replace(/^\s*(\*|\/\/|>)\s?/gm, '')
		.replace(/`|\*\*/g, '')
		.replace(/\s+/g, ' ');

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
	/** Missing paths, checked against git's ignore rules at the end: build output is not a doc's. */
	const missing: Array<{ path: string; problem: string }> = [];
	const resolve_from = (doc: string, target: string) =>
		target.startsWith('/')
			? target.slice(1)
			: path.posix.normalize(path.posix.join(path.posix.dirname(doc), target));

	const base_docs = repo.files.filter((f) => AGENT_DOC_RE.test(f));
	const named = new Set<string>();
	for (const doc of base_docs)
		for (const m of repo.read(doc).matchAll(/[\w./-]*README\.md/g)) {
			const p = m[0].startsWith('../') ? resolve_from(doc, m[0]) : m[0];
			if (tracked.has(p)) named.add(p);
		}
	const docs = [...new Set([...base_docs, ...named])];
	if (docs.length === 0) problems.push('no agent doc found (AGENTS.md, CONTRIBUTING.md, …)');
	for (const doc of docs) {
		const text = repo.read(doc);
		for (const m of text.matchAll(TICKED_RE)) {
			const token = m[1].trim();
			const p = token.startsWith('../')
				? NOT_A_PATH_RE.test(token)
					? null
					: resolve_from(doc, token.replace(/[:#].*$/, '')).replace(/\/$/, '')
				: as_path(token, top);
			if (p !== null && !exists(p))
				missing.push({
					path: p,
					problem: `${doc}:${line_of(text, m.index)}: \`${p}\` does not exist`
				});
		}
		const prose = text
			.replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, (b) => b.replace(/[^\n]/g, ' '))
			.replace(/`[^`\n]+`/g, (c) => ' '.repeat(c.length));
		for (const m of prose.matchAll(LINK_RE)) {
			const target = m[1];
			if (/^[a-z][a-z+.-]*:/i.test(target) || NOT_A_PATH_RE.test(target)) continue;
			const [file, anchor] = target.split('#');
			const p = file === '' ? doc : resolve_from(doc, decodeURI(file)).replace(/\/$/, '');
			if (p.startsWith('..')) continue;
			const at = `${doc}:${line_of(text, m.index)}`;
			if (!exists(p))
				missing.push({ path: p, problem: `${at}: the link to \`${p}\` names nothing` });
			else if (anchor && file === '' && !has_section(text, { anchor }))
				problems.push(`${at}: the link to \`#${anchor}\` names no heading in this doc`);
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

	const md_by_name = new Map<string, string[]>();
	for (const f of repo.files.filter((f) => f.endsWith('.md'))) {
		const list = md_by_name.get(path.posix.basename(f)) ?? [];
		list.push(f);
		md_by_name.set(path.posix.basename(f), list);
	}
	/** The markdown file a citation in `file` names: its path, from the root or from `file`'s
	 *  folder, or the one tracked file with that name. */
	const cited = (file: string, name: string): string | null => {
		if (tracked.has(name)) return name;
		const near = resolve_from(file, name);
		if (tracked.has(near)) return near;
		const by_name = md_by_name.get(path.posix.basename(name)) ?? [];
		const hits = by_name.filter((f) => f.endsWith(`/${name}`) || f === name);
		return hits.length === 1 ? hits[0] : null;
	};
	for (const file of repo.files) {
		if (file.startsWith('internal/checks/doc-refs')) continue;
		if (file.endsWith('CHANGELOG.md') || !/\.(ts|js|svelte|md|svx|json|yml|yaml|tla)$/.test(file))
			continue;
		const text = repo.read(file);
		if (text.includes('internal/notes/'))
			for (const m of text.matchAll(NOTE_REF_RE))
				if (!tracked.has(m[0]))
					problems.push(`${file}:${line_of(text, m.index)}: \`${m[0]}\` does not exist`);
		if (!text.includes('.md')) continue;
		for (const m of text.matchAll(CITE_RE)) {
			const [, name, anchor, number, title, curly, rung] = m;
			const target = cited(file, name);
			if (target === null) continue;
			const cite = { anchor, number, title: title ?? curly, rung };
			if (has_section(repo.read(target), cite)) continue;
			const what = anchor
				? `#${anchor}`
				: number
					? `§${number}`
					: rung
						? `Rung ${rung}`
						: `"${cite.title}"`;
			problems.push(
				`${file}:${line_of(text, m.index)}: cites ${what} of \`${target}\`, which has no such heading`
			);
		}
	}

	const promises = repo.files.filter((f) => PROMISE_RE.test(f));
	if (promises.length === 0) problems.push('no formal promise found in internal/formal/promises/');
	const quoted = repo.files
		.filter((f) => QUOTED_SOURCE_RE.test(f))
		.map((f) => plain_words(quotable(f, repo.read(f))));
	const said = (words: string) => quoted.some((text) => text.includes(words));
	for (const file of promises) {
		const lines = repo.read(file).split('\n');
		const comment = lines
			.map((l) => (l.startsWith('\\*') ? l.slice(2) : '\n'))
			.join(' ')
			.replace(/[ \t]+/g, ' ');
		const line_with = (words: string) =>
			lines.findIndex((l) => plain_words(l).includes(words.split(' ').slice(0, 3).join(' '))) + 1;
		const tail =
			'A promise quotes the docs; if they do not say it, ask the owner before writing it';
		for (const m of comment.matchAll(/"([^"\n]+)"/g)) {
			const parts = m[1]
				.split(/\.\.\.|…/)
				.map((part) =>
					plain_words(part)
						.trim()
						.replace(/[.,:;]+$/, '')
				)
				.filter((words) => words !== '');
			if (parts.length === 0 || quoted.some((text) => holds_in_order(text, parts))) continue;
			const unsaid = parts.filter((words) => !said(words));
			for (const words of unsaid)
				problems.push(
					`${file}:${line_with(words)}: quotes "${words}", which the docs a promise may quote no longer say. ${tail}`
				);
			if (unsaid.length === 0)
				problems.push(
					`${file}:${line_with(parts[0])}: quotes "${parts.join(' ... ')}", whose parts no one doc a promise may quote says in that order. ${tail}`
				);
		}
	}

	const ignored = repo.ignored?.(missing.map((m) => m.path)) ?? new Set<string>();
	for (const m of missing) if (!ignored.has(m.path)) problems.push(m.problem);
	return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const problems = check_doc_refs(git_repo());
	for (const p of problems) console.error(p);
	if (problems.length > 0) {
		console.error(`\n${problems.length} reference(s) in the agent docs name nothing that exists.`);
		process.exit(1);
	}
	console.log('agent docs: every path, link, test, note and section they name exists');
}
