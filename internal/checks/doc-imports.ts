// EVERY DOCUMENTED IMPORT RESOLVES. A code sample in a JSDoc block, a README, the docs site or the
// skill that says `import { a } from '<workspace package>/<subpath>'` names a subpath the package's
// `exports` has, and an `a` the module there exports. Read from the source each export maps to
// (`dist/x.js` is built from `src/x.ts`), so no build is needed.
//
//   node internal/checks/doc-imports.ts        name each broken import, failing when there is one
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

type Node = Record<string, unknown> & { type: string; start: number; end: number };
type Parse = (
	id: string,
	code: string
) => { program: Node; comments: { start: number; end: number }[] };

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { parseSync } = createRequire(path.join(ROOT, 'packages/core/package.json'))(
	'rolldown/utils'
) as { parseSync: Parse };

const SCANNED: readonly string[] = [
	':(glob)packages/*/src/**',
	':(glob)packages/*/README.md',
	':(glob)apps/docs/src/content/**/*.md',
	':(glob)apps/docs/src/content/**/*.svx',
	':(glob)packages/ogygia/skill/*.md'
];

const SCANNED_EXT: ReadonlySet<string> = new Set(['.ts', '.js', '.svelte', '.md', '.svx']);

export type Pkg = { name: string; dir: string; exports: unknown };

export type Broken = { file: string; line: number; spec: string; problem: string };

/** One `{ names } from 'spec'` sample: its 1-based line and its imported names. */
export type Sample = { line: number; spec: string; names: string[] };

const IDENT = /^[A-Za-z_$][\w$]*$/;

/** Every `import { … } from '…'` in `text`, read through JSDoc `*` and `//` line prefixes. */
export function samples(text: string): Sample[] {
	const flat = text.replace(/^[ \t]*(?:\*(?!\/)|\/\/)[ \t]?/gm, '');
	const found: Sample[] = [];
	for (const m of flat.matchAll(
		/\bimport\s+(?:type\s+)?\{([^{}]*)\}\s*from\s*['"]([^'"\s]+)['"]/g
	)) {
		const names = m[1]!
			.split(',')
			.map((n) =>
				n
					.trim()
					.replace(/^type\s+/, '')
					.split(/\s+as\s+/)[0]!
					.trim()
			)
			.filter((n) => IDENT.test(n));
		const line = flat.slice(0, m.index).split('\n').length;
		found.push({ line, spec: m[2]!, names });
	}
	return found;
}

/** The leaf targets of one `exports` entry, every condition included. */
function leaves(target: unknown): string[] {
	if (typeof target === 'string') return [target];
	if (Array.isArray(target)) return target.flatMap(leaves);
	if (target && typeof target === 'object') return Object.values(target).flatMap(leaves);
	return [];
}

/** The `exports` entry for `subpath` (`.` or `./x`), patterns with one `*` included. */
export function entry(exports: unknown, subpath: string): string[] | null {
	if (exports === undefined || exports === null) return null;
	const map =
		typeof exports === 'string' ||
		Array.isArray(exports) ||
		!Object.keys(exports as object).some((k) => k.startsWith('.'))
			? { '.': exports }
			: (exports as Record<string, unknown>);
	if (subpath in map) return leaves(map[subpath]);
	for (const [key, target] of Object.entries(map)) {
		const star = key.indexOf('*');
		if (star < 0) continue;
		const head = key.slice(0, star);
		const tail = key.slice(star + 1);
		if (subpath.startsWith(head) && subpath.endsWith(tail) && subpath.length >= key.length - 1) {
			const hole = subpath.slice(head.length, subpath.length - tail.length);
			return leaves(target).map((t) => t.replaceAll('*', hole));
		}
	}
	return null;
}

/** The source file a built target comes from: `./dist/a/b.js` (or `.d.ts`) is `src/a/b.ts`. */
export function source_of(dir: string, target: string): string | null {
	const rel = target.replace(/^\.\//, '');
	if (!/^(?:src|dist)\//.test(rel)) return null;
	const stem = rel.replace(/^dist\//, 'src/').replace(/\.d\.ts$|\.(?:m|c)?js$|\.ts$/, '');
	return (
		[`${stem}.ts`, `${stem}.js`, `${stem}/index.ts`]
			.map((candidate) => path.join(dir, candidate))
			.find((file) => existsSync(file)) ?? null
	);
}

type Exports = { names: Set<string>; open: boolean };

/** The names a module exports, following its re-exports; `open` when one leaves the workspace. */
export function exports_of(file: string, pkgs: readonly Pkg[], seen = new Set<string>()): Exports {
	const out: Exports = { names: new Set(), open: false };
	if (seen.has(file)) return out;
	seen.add(file);
	const { program } = parseSync(file, readFileSync(file, 'utf8'));
	const name_of = (n: unknown): string | undefined => {
		const node = n as { name?: string; value?: string } | null;
		return node?.name ?? node?.value;
	};
	const from = (spec: string): Exports | null => {
		if (spec.startsWith('.')) {
			const base = path.resolve(path.dirname(file), spec);
			const hit = [base, `${base.replace(/\.js$/, '')}.ts`, `${base}.ts`, `${base}/index.ts`].find(
				(f) => /\.(?:ts|js)$/.test(f) && existsSync(f)
			);
			return hit ? exports_of(hit, pkgs, seen) : null;
		}
		const files = resolve(spec, pkgs);
		if (!files || typeof files === 'string' || files.length === 0) return null;
		return exports_of(files[0]!, pkgs, seen);
	};
	for (const node of program.body as Node[]) {
		if (node.type === 'ExportDefaultDeclaration' || node.type === 'TSExportAssignment') {
			out.names.add('default');
		} else if (node.type === 'ExportAllDeclaration') {
			const as = name_of(node.exported);
			if (as) out.names.add(as);
			else {
				const inner = from(name_of(node.source)!);
				if (!inner) out.open = true;
				else {
					for (const n of inner.names) if (n !== 'default') out.names.add(n);
					out.open ||= inner.open;
				}
			}
		} else if (node.type === 'ExportNamedDeclaration') {
			const decl = node.declaration as Node | null;
			if (decl?.type === 'VariableDeclaration') {
				for (const d of decl.declarations as Node[]) collect_binding(d.id as Node, out.names);
			} else if (decl) {
				const id = name_of(decl.id);
				if (id) out.names.add(id);
			}
			for (const s of (node.specifiers as Node[] | undefined) ?? []) {
				const as = name_of(s.exported);
				if (as) out.names.add(as);
			}
		}
	}
	return out;
}

function collect_binding(id: Node, into: Set<string>): void {
	switch (id.type) {
		case 'Identifier':
			into.add(id.name as string);
			return;
		case 'ObjectPattern':
			for (const p of id.properties as Node[])
				collect_binding((p.type === 'RestElement' ? p.argument : p.value) as Node, into);
			return;
		case 'ArrayPattern':
			for (const e of (id.elements as (Node | null)[]).filter((e) => e !== null))
				collect_binding(e, into);
			return;
		case 'AssignmentPattern':
			collect_binding(id.left as Node, into);
			return;
		case 'RestElement':
			collect_binding(id.argument as Node, into);
	}
}

/** The workspace package `spec` names and its subpath, or null when it is not one of ours. */
export function owner(spec: string, pkgs: readonly Pkg[]): { pkg: Pkg; subpath: string } | null {
	for (const pkg of pkgs) {
		if (spec === pkg.name) return { pkg, subpath: '.' };
		if (spec.startsWith(`${pkg.name}/`)) return { pkg, subpath: `.${spec.slice(pkg.name.length)}` };
	}
	return null;
}

/** The source files `spec` resolves to, a problem string when it does not, or null when it is not ours. */
export function resolve(spec: string, pkgs: readonly Pkg[]): string[] | string | null {
	const hit = owner(spec, pkgs);
	if (!hit) return null;
	const targets = entry(hit.pkg.exports, hit.subpath);
	if (!targets) return `${hit.pkg.name} has no export "${hit.subpath}"`;
	const files = [
		...new Set(
			targets.flatMap((t) => {
				const f = source_of(hit.pkg.dir, t);
				return f ? [f] : [];
			})
		)
	];
	return files;
}

/** The workspace's packages, longest name first so `ogygia-x` is never read as `ogygia`. */
export function workspace(root: string = ROOT): Pkg[] {
	const files = execFileSync('git', ['ls-files', '-z', ':(glob)packages/*/package.json'], {
		cwd: root,
		encoding: 'utf8'
	})
		.split('\0')
		.filter(Boolean);
	return files
		.map((f) => {
			const json = JSON.parse(readFileSync(path.join(root, f), 'utf8')) as {
				name: string;
				exports?: unknown;
			};
			return { name: json.name, dir: path.join(root, path.dirname(f)), exports: json.exports };
		})
		.sort((a, b) => b.name.length - a.name.length);
}

/** A code file's comments, each at its own line; everything else blanked to its newlines. */
export function comments_only(file: string, text: string): string {
	const spans: [number, number][] = [];
	if (file.endsWith('.svelte')) {
		for (const m of text.matchAll(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g))
			spans.push([m.index, m.index + m[0].length]);
	} else {
		const { comments } = parseSync(file, text) as { comments: { start: number; end: number }[] };
		for (const c of comments) spans.push([c.start, c.end]);
	}
	let out = '';
	let at = 0;
	for (const [start, end] of spans) {
		out += text.slice(at, start).replace(/[^\n]/g, '') + text.slice(start, end);
		at = end;
	}
	return out + text.slice(at).replace(/[^\n]/g, '');
}

const CODE_EXT: ReadonlySet<string> = new Set(['.ts', '.js', '.svelte']);

/** Each documented import in `text` that does not resolve, or names what its module lacks. */
export function check_text(file: string, text: string, pkgs: readonly Pkg[]): Broken[] {
	const broken: Broken[] = [];
	const docs = CODE_EXT.has(path.extname(file)) ? comments_only(file, text) : text;
	for (const s of samples(docs)) {
		const files = resolve(s.spec, pkgs);
		if (files === null) continue;
		if (typeof files === 'string') {
			broken.push({ file, line: s.line, spec: s.spec, problem: files });
			continue;
		}
		for (const f of files) {
			const { names, open } = exports_of(f, pkgs);
			if (open) continue;
			const missing = s.names.filter((n) => !names.has(n));
			if (missing.length > 0)
				broken.push({
					file,
					line: s.line,
					spec: s.spec,
					problem: `${path.relative(ROOT, f)} does not export ${missing.join(', ')}`
				});
		}
	}
	return broken;
}

/** Every broken documented import under the scanned paths. */
export function find_broken(root: string = ROOT): Broken[] {
	const pkgs = workspace(root);
	const files = execFileSync('git', ['ls-files', '-z', ...SCANNED], { cwd: root, encoding: 'utf8' })
		.split('\0')
		.filter((f) => f && SCANNED_EXT.has(path.extname(f)));
	return files.flatMap((f) => check_text(f, readFileSync(path.join(root, f), 'utf8'), pkgs));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const broken = find_broken();
	for (const b of broken) console.error(`${b.file}:${b.line}: '${b.spec}': ${b.problem}`);
	if (broken.length > 0) process.exit(1);
	console.log('every documented import resolves');
}
