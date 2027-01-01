#!/usr/bin/env node
/**
 * THE SKILL NAMES WHAT SHIPS. The ogygia skill (`.claude/skills/ogygia/SKILL.md`, shipped to apps)
 * tells an app's agent which functions, components and options to use. A rename that leaves the
 * skill behind sends that agent to a name that is gone. Each backticked span in its prose (outside
 * code blocks) is read by where a name stands in it:
 *
 * - "`name(…)` from `'<our package>/<subpath>'`": that entry exports `name` (code samples are
 *   `doc-imports.ts`'s);
 * - an import attribute, `with { key: … }`: `key` is one the compiler reads (`DEFAULT_IMPORT_KEYS`
 *   in packages/compiler/src/region/transform.ts);
 * - a component, `<Name …>`: some package entry exports `Name`;
 * - an option, `name({ key, other: … })`: some type in a package's source declares `key`;
 * - any other name of 4 characters or more: a name in package code (comments and prose strings
 *   left out), a package's name or export subpath, or a code span or block of the docs.
 *
 * An example name the skill makes up goes in `EXAMPLE_NAMES`, a retired one it warns about in
 * `RETIRED_NAMES`. A name only a comment, a message or docs prose says is not real: it is what a
 * stale sentence leaves behind. A corpus that comes out empty fails.
 *
 *   node internal/checks/skill-names.ts      name each one that names nothing, failing when there is one
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parse_svelte } from 'svelte/compiler';
import { entry, exports_of, resolve, workspace, type Pkg } from './doc-imports.ts';

type Node = Record<string, unknown> & { type: string; start: number; end: number };
type Parse = (
	id: string,
	code: string
) => { program: Node; comments: { start: number; end: number }[]; errors: { message: string }[] };

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { parseSync } = createRequire(path.join(ROOT, 'packages/core/package.json'))(
	'rolldown/utils'
) as { parseSync: Parse };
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
	'sharedHooks',
	'getRuntime',
	'setRuntime',
	'exportsFlag',
	'AppRuntime',
	'Active'
]);
/** Names that are gone, which the skill names to say so. Only a bare mention: as an option, an
 *  import attribute or a component, a retired name fails like any other. */
export const RETIRED_NAMES: ReadonlySet<string> = new Set([
	'debarrel',
	'regionTtl',
	'experiment',
	'allowOverrides',
	'onExposure',
	'batchExposures'
]);
/** Real names from outside ogygia the skill quotes: a product, a header, a DOM method. */
export const OUTSIDE_NAMES: ReadonlySet<string> = new Set([
	'SvelteKit',
	'Surrogate',
	'createContextualFragment'
]);
const FROM_RE = /`([A-Za-z_$][\w$]*)(?:[(<.][^`]*)?`\s+from\s+`'([^'`]+)'`/g;
const TICKED_RE = /`([^`\n]+)`/g;
const WORD_RE = /[A-Za-z_$][\w$]*/g;
const ATTRS_RE = /\bwith:?\s*\{/g;
const COMPONENT_RE = /(?<![\w$])<([A-Z][\w$]*)/g;
const OPTIONS_RE = /(?<![\w$.])([A-Za-z_$][\w$]*)\(\{/g;
const QUOTED_RE = /'[^']*'|"[^"]*"/g;
const SOURCE_RE = /^packages\/[^/]+\/src\/.*\.(ts|js|svelte)$/;
const DOCS_RE = /^apps\/docs\/src\/content\/.*\.(md|svx)$/;
const TRANSFORM = 'packages/compiler/src/region/transform.ts';
const IDENT_RE = /^[A-Za-z_$][\w$]*/;

/** The part of the skill an app gets, with its code blocks blanked to their newlines. */
export function shipped_prose(skill: string): string {
	const end = skill.indexOf('## In this monorepo');
	return (end === -1 ? skill : skill.slice(0, end)).replace(/```[\s\S]*?```/g, (block) =>
		block.replace(/[^\n]/g, '')
	);
}

/** The names the skill may use, by the place a name stands. */
export interface Names {
	/** Every name in package code (comments and prose strings left out), the packages' names and
	 *  export subpaths, and the docs' code spans and blocks. */
	readonly code: ReadonlySet<string>;
	/** Every name a package entry exports. */
	readonly exports: ReadonlySet<string>;
	/** Every property a type in a package's source declares: the option keys. */
	readonly type_keys: ReadonlySet<string>;
	/** The import attributes the compiler reads on a component import. */
	readonly import_keys: ReadonlySet<string>;
}

/** The top-level keys of the object literal that opens at `from` (just after its `{`):
 *  `a`, `b` and `c` in `{ a, b: { d: 1 }, c?: y }`. The object may run past the span's end. */
export function keys_of(text: string, from: number): string[] {
	const body = text.slice(from).replace(QUOTED_RE, (q) => ' '.repeat(q.length));
	const keys: string[] = [];
	let depth = 0;
	let expect_key = true;
	for (let i = 0; i < body.length; i++) {
		const ch = body[i];
		if (ch === '{' || ch === '[' || ch === '(') depth++;
		else if (ch === '}' || ch === ']' || ch === ')') {
			if (depth-- === 0) break;
		} else if (depth === 0 && ch === ',') expect_key = true;
		else if (depth === 0 && expect_key && /[A-Za-z_$]/.test(ch)) {
			const key = IDENT_RE.exec(body.slice(i))![0];
			const after = body.slice(i + key.length).trimStart()[0];
			if (after === undefined || ':,?}'.includes(after)) keys.push(key);
			expect_key = false;
			i += key.length - 1;
		} else if (depth === 0 && !/\s/.test(ch)) expect_key = false;
	}
	return keys;
}

/** Every name in `prose` that names nothing, as `SKILL.md:line: what is wrong`. */
export function check_skill_names(
	prose: string,
	names: Names,
	exported: (name: string, spec: string) => boolean | null
): string[] {
	const problems: string[] = [];
	const line_of = (index: number) => prose.slice(0, index).split('\n').length;
	const example = (w: string) => EXAMPLE_NAMES.has(w);
	const known = (w: string) => example(w) || RETIRED_NAMES.has(w) || OUTSIDE_NAMES.has(w);
	for (const m of prose.matchAll(FROM_RE)) {
		const ok = exported(m[1], m[2]);
		if (ok === false)
			problems.push(`${SKILL}:${line_of(m.index)}: '${m[2]}' does not export \`${m[1]}\``);
	}
	const reported = new Set<string>();
	const report = (w: string, index: number, what: string) => {
		if (reported.has(w)) return;
		reported.add(w);
		problems.push(`${SKILL}:${line_of(index)}: \`${w}\` ${what}`);
	};
	const attrs = [...names.import_keys].join(', ');
	for (const m of prose.matchAll(TICKED_RE)) {
		const span = m[1];
		const placed = new Set<string>();
		for (const a of span.matchAll(ATTRS_RE))
			for (const key of keys_of(span, a.index + a[0].length)) {
				placed.add(key);
				if (!names.import_keys.has(key) && !example(key))
					report(key, m.index, `is not an import attribute the compiler reads (${attrs})`);
			}
		for (const c of span.matchAll(COMPONENT_RE)) {
			placed.add(c[1]);
			const placeholder = /^[A-Z_]+$/.test(c[1]);
			if (!placeholder && !names.exports.has(c[1]) && !example(c[1]))
				report(c[1], m.index, 'is a component no package exports');
		}
		for (const o of span.matchAll(OPTIONS_RE)) {
			if (!names.exports.has(o[1])) continue;
			for (const key of keys_of(span, o.index + o[0].length)) {
				placed.add(key);
				if (!names.type_keys.has(key) && !example(key))
					report(key, m.index, "is an option no package's types declare");
			}
		}
		for (const w of span.replace(QUOTED_RE, (q) => q.slice(1, -1)).match(WORD_RE) ?? []) {
			if (w.length < 4 || placed.has(w) || known(w)) continue;
			if (names.code.has(w) || names.exports.has(w) || names.type_keys.has(w)) continue;
			report(
				w,
				m.index,
				'is in no package code, manifest or docs code (an example name goes in EXAMPLE_NAMES, a retired one in RETIRED_NAMES)'
			);
		}
	}
	return problems;
}

/** Every node of an ESTree-shaped tree (oxc's, or Svelte's). */
function* nodes(node: unknown): Generator<Node> {
	if (Array.isArray(node)) for (const child of node) yield* nodes(child);
	else if (node && typeof node === 'object') {
		const n = node as Node;
		if (typeof n.type === 'string') yield n;
		for (const [key, value] of Object.entries(n))
			if (key !== 'parent' && key !== 'loc' && typeof value === 'object') yield* nodes(value);
	}
}

/** Does a string in code read as prose (a message), not a name? */
const prose_string = (value: unknown): boolean => typeof value === 'string' && /\s/.test(value);

/** One code file's names, with its comments, prose strings and markup text left out; and the
 *  properties its types declare. Throws when the file does not parse. */
export function code_names(file: string, text: string): { words: string[]; type_keys: string[] } {
	const cut: Array<[number, number]> = [];
	let tree: unknown;
	if (file.endsWith('.svelte')) {
		const ast = parse_svelte(text, { modern: true }) as unknown as { comments: Node[] };
		for (const c of ast.comments) cut.push([c.start, c.end]);
		tree = ast;
	} else {
		const result = parseSync(file, text);
		if (result.errors.length > 0) throw new Error(`${file}: ${result.errors[0].message}`);
		for (const c of result.comments) cut.push([c.start, c.end]);
		tree = result.program;
	}
	const type_keys: string[] = [];
	for (const n of nodes(tree)) {
		if (n.type === 'Comment' || n.type === 'Text') cut.push([n.start, n.end]);
		else if (n.type === 'Literal' && prose_string(n.value)) cut.push([n.start, n.end]);
		else if (n.type === 'TemplateElement' && prose_string((n.value as { raw?: string }).raw))
			cut.push([n.start, n.end]);
		else if (n.type === 'TSPropertySignature' || n.type === 'TSMethodSignature') {
			const key = n.key as { name?: string; value?: unknown };
			const name = key.name ?? key.value;
			if (typeof name === 'string') type_keys.push(name);
		}
	}
	let kept = text;
	if (cut.length > 0) {
		const mask = new Uint8Array(text.length);
		for (const [from, to] of cut) mask.fill(1, from, to);
		kept = text.replace(/[^]/g, (ch, i: number) => (mask[i] ? ' ' : ch));
	}
	return { words: kept.match(WORD_RE) ?? [], type_keys };
}

/** The import attributes the compiler reads on a component import: what its
 *  `component_attribute_keys` returns for the default import keys. */
export function import_keys_of(text: string): string[] {
	const { program } = parseSync(TRANSFORM, text);
	for (const n of nodes(program)) {
		if (n.type !== 'FunctionDeclaration') continue;
		if ((n.id as { name?: string } | null)?.name !== 'component_attribute_keys') continue;
		const ret = [...nodes(n.body)].find((r) => r.type === 'ReturnStatement');
		const list = ret?.argument as Node | undefined;
		if (list?.type !== 'ArrayExpression') break;
		return (list.elements as Node[]).map((e) =>
			e.type === 'Literal'
				? String(e.value)
				: ((e as { property?: { name?: string } }).property?.name ?? '')
		);
	}
	throw new Error(
		`${TRANSFORM}: no \`component_attribute_keys\` returning a list, so the import attributes cannot be read`
	);
}

/** The code spans and blocks of a docs page, each on one line. */
function docs_code(text: string): string {
	const blocks = [...text.matchAll(/^(```|~~~)[^\n]*\n([\s\S]*?)^\1/gm)].map((m) => m[2]);
	const spans = [...text.matchAll(TICKED_RE)].map((m) => m[1]);
	return [...blocks, ...spans].join('\n');
}

/** The names the skill may use, read from the repository at `root`. Throws when a part is empty. */
export function names_of(root: string = ROOT, pkgs: readonly Pkg[] = workspace(root)): Names {
	const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' })
		.split('\0')
		.filter(Boolean);
	const code = new Set<string>();
	const type_keys = new Set<string>();
	const exports = new Set<string>();
	for (const f of files.filter((f) => SOURCE_RE.test(f) && !f.endsWith('.d.ts'))) {
		const found = code_names(f, readFileSync(path.join(root, f), 'utf8'));
		for (const w of found.words) code.add(w);
		for (const k of found.type_keys) type_keys.add(k);
	}
	for (const f of files.filter((f) => DOCS_RE.test(f)))
		for (const w of docs_code(readFileSync(path.join(root, f), 'utf8')).match(WORD_RE) ?? [])
			code.add(w);
	for (const pkg of pkgs) {
		for (const w of pkg.name.match(WORD_RE) ?? []) code.add(w);
		const subpaths = Object.keys((pkg.exports as Record<string, unknown> | null) ?? {}).filter(
			(k) => k.startsWith('.') && !k.includes('*')
		);
		for (const sub of subpaths.length > 0 ? subpaths : ['.']) {
			for (const w of sub.match(WORD_RE) ?? []) code.add(w);
			const targets = entry(pkg.exports, sub);
			if (targets === null) continue;
			for (const t of targets) if (t.endsWith('.svelte')) exports.add(path.basename(t, '.svelte'));
			const resolved = resolve(pkg.name + sub.slice(1), pkgs);
			if (!Array.isArray(resolved)) continue;
			for (const file of resolved) for (const n of exports_of(file, pkgs).names) exports.add(n);
		}
	}
	const import_keys = new Set(import_keys_of(readFileSync(path.join(root, TRANSFORM), 'utf8')));
	for (const [part, set] of Object.entries({ code, exports, type_keys, import_keys }))
		if (set.size === 0)
			throw new Error(`skill-names: no ${part} found, so every name would fail open`);
	return { code, exports, type_keys, import_keys };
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
	const pkgs = workspace();
	const problems = check_skill_names(
		shipped_prose(readFileSync(path.join(ROOT, SKILL), 'utf8')),
		names_of(ROOT, pkgs),
		exported_by(pkgs)
	);
	for (const p of problems) console.error(p);
	if (problems.length > 0) process.exit(1);
	console.log('the skill names only what ships');
}
