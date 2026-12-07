#!/usr/bin/env node
/**
 * THE SKILL NAMES WHAT SHIPS. The ogygia skill (`.claude/skills/ogygia/SKILL.md`, shipped to apps)
 * tells an app's agent which functions, components and options to use. A rename that leaves the
 * skill behind sends that agent to a name that is gone:
 *
 * - "`name(…)` from `'<our package>/<subpath>'`" in its prose names something that entry exports
 *   (its code samples are `doc-imports.ts`'s);
 * - every other backticked name in its prose (4 characters or more, outside code blocks) is a word
 *   in some package's source, a package.json or the docs, unless it is an example name the skill
 *   makes up (`EXAMPLE_NAMES`) or a retired name it warns about (`RETIRED_NAMES`).
 *
 *   node internal/checks/skill-names.ts      name each one that names nothing, failing when there is one
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { exports_of, resolve, workspace, type Pkg } from './doc-imports.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const SKILL = '.claude/skills/ogygia/SKILL.md';
/** Names the skill makes up for its examples: an app's own functions and values. */
export const EXAMPLE_NAMES: ReadonlySet<string> = new Set([
	'isFaq',
	'myRewrite',
	'localizeMarks',
	'hasRuntime',
	'headerRegion',
	'regionValue',
	'itsVitePlugin',
	'sharedHooks'
]);
/** Names that are gone, which the skill names to say so. */
export const RETIRED_NAMES: ReadonlySet<string> = new Set(['debarrel']);
const FROM_RE = /`([A-Za-z_$][\w$]*)(?:[(<.][^`]*)?`\s+from\s+`'([^'`]+)'`/g;
const TICKED_RE = /`([^`\n]+)`/g;
const WORD_RE = /[A-Za-z_$][\w$]*/g;
/** Where a real name is found: package source and manifests, and the docs. */
const CORPUS_RE =
	/^(packages\/[^/]+\/src\/|packages\/[^/]+\/package\.json$|apps\/docs\/src\/content\/)/;

/** The part of the skill an app gets, with its code blocks blanked to their newlines. */
export function shipped_prose(skill: string): string {
	const end = skill.indexOf('## In this monorepo');
	return (end === -1 ? skill : skill.slice(0, end)).replace(/```[\s\S]*?```/g, (block) =>
		block.replace(/[^\n]/g, '')
	);
}

/** Every name in `prose` that names nothing, as `SKILL.md:line: what is wrong`. */
export function check_skill_names(
	prose: string,
	corpus: ReadonlySet<string>,
	exported: (name: string, spec: string) => boolean | null
): string[] {
	const problems: string[] = [];
	const line_of = (index: number) => prose.slice(0, index).split('\n').length;
	for (const m of prose.matchAll(FROM_RE)) {
		const ok = exported(m[1], m[2]);
		if (ok === false)
			problems.push(`${SKILL}:${line_of(m.index)}: '${m[2]}' does not export \`${m[1]}\``);
	}
	const reported = new Set<string>();
	for (const m of prose.matchAll(TICKED_RE))
		for (const w of m[1].match(WORD_RE) ?? []) {
			if (w.length < 4 || corpus.has(w) || EXAMPLE_NAMES.has(w) || RETIRED_NAMES.has(w)) continue;
			if (reported.has(w)) continue;
			reported.add(w);
			problems.push(
				`${SKILL}:${line_of(m.index)}: \`${w}\` is in no package, manifest or docs page (an example name goes in EXAMPLE_NAMES, a retired one in RETIRED_NAMES)`
			);
		}
	return problems;
}

/** The words of the corpus at `root`. */
export function corpus_of(root: string = ROOT): Set<string> {
	const words = new Set<string>();
	const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' })
		.split('\0')
		.filter((f) => CORPUS_RE.test(f) && /\.(ts|js|svelte|json|md|svx)$/.test(f));
	for (const f of files)
		for (const w of readFileSync(path.join(root, f), 'utf8').match(WORD_RE) ?? []) words.add(w);
	return words;
}

/** Does the entry `spec` names export `name` (null: not one of ours, or its exports are open)? */
export function exported_by(pkgs: readonly Pkg[]): (name: string, spec: string) => boolean | null {
	return (name, spec) => {
		const files = resolve(spec, pkgs);
		if (files === null) return null;
		if (typeof files === 'string') return false;
		return files.some((f) => {
			const e = exports_of(f, pkgs);
			return e.open || e.names.has(name);
		});
	};
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const problems = check_skill_names(
		shipped_prose(readFileSync(path.join(ROOT, SKILL), 'utf8')),
		corpus_of(),
		exported_by(workspace())
	);
	for (const p of problems) console.error(p);
	if (problems.length > 0) process.exit(1);
	console.log('the skill names only what ships');
}
