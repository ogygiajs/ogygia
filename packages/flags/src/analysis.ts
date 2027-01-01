/**
 * The flags plugin's analysis (§4.3): which modules define an instance, which declare members on
 * one, which read members (the inventory), and the build errors it can see.
 *
 * @internal
 *
 * @packageDocumentation
 */
import fs from 'node:fs';
import path from 'node:path';
import { dedent } from '@ogygia/core/contract';

/** What one module does with flags. */
export interface ModuleFacts {
	/** Calls `defineFlags` imported from `@ogygia/flags`. */
	readonly defines: boolean;
	/** The local names of instances it imports or defines that it calls a declarer on. */
	readonly declares: boolean;
	/** Each `X.read(e, { … })` / `X.decisions(e, { … })` with a literal members object: its identifiers. */
	readonly reads: readonly (readonly string[])[];
	/** A top-level `await` that reaches `.catalog(` (§4.3 guard 1). */
	readonly top_level_catalog: boolean;
	/** `export const prerender = true`. */
	readonly prerendered: boolean;
	/** Relative and `$lib` specifiers it imports. */
	readonly imports: readonly string[];
}

const DEFINES_RE = /import\s*\{[^}]*\bdefineFlags\b[^}]*\}\s*from\s*['"]@ogygia\/flags['"]/;
const DECLARER_RE =
	/\b[A-Za-z_$][\w$]*(?:\.namespace\([^)]*\)|\.layer\([^)]*\))?\.(?:flag|experiment|layer|namespace)\s*\(/;
const READ_RE = /\b[A-Za-z_$][\w$]*\.(?:read|decisions)\s*\(\s*[^,()]+,\s*\{([^{}]*)\}\s*\)/g;
const IMPORT_RE = /(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]/g;
const PRERENDER_RE = /export\s+const\s+prerender\s*=\s*true\b/;

/** The facts of one module's code. */
export function facts_of(code: string): ModuleFacts {
	const reads: string[][] = [];
	for (const m of code.matchAll(READ_RE)) {
		const body = m[1]!;
		const names: string[] = [];
		let literal = true;
		for (const part of body.split(',')) {
			const p = part.trim();
			if (!p) continue;
			const kv = /^([A-Za-z_$][\w$]*)(?:\s*:\s*([A-Za-z_$][\w$]*))?$/.exec(p);
			if (!kv) {
				literal = false;
				break;
			}
			names.push(kv[2] ?? kv[1]!);
		}
		if (literal) reads.push(names);
	}
	const imports: string[] = [];
	for (const m of code.matchAll(IMPORT_RE)) {
		const spec = m[1]!;
		if (spec.startsWith('.') || spec.startsWith('$lib')) imports.push(spec);
	}
	return {
		defines: DEFINES_RE.test(code),
		declares: DECLARER_RE.test(code),
		reads,
		top_level_catalog: code
			.split('\n')
			.some(
				(l) =>
					/^(?:export\s+)?(?:const|let|var)?[^/]*\bawait\b.*\.catalog\s*\(/.test(l) &&
					!/^\s/.test(l)
			),
		prerendered: PRERENDER_RE.test(code),
		imports
	};
}

/** Every `.ts`/`.js` module under `dir`. */
export function modules_under(dir: string): string[] {
	const out: string[] = [];
	const walk = (d: string) => {
		let list: fs.Dirent[];
		try {
			list = fs.readdirSync(d, { withFileTypes: true });
			// oxlint-disable-next-line ogygia/no-silent-failures -- a folder that cannot be read holds no module the app builds
		} catch {
			return;
		}
		for (const e of list) {
			const p = path.join(d, e.name);
			if (e.isDirectory()) {
				if (e.name !== 'node_modules' && !e.name.startsWith('.')) walk(p);
			} else if (
				/\.(?:ts|js)$/.test(e.name) &&
				!e.name.endsWith('.d.ts') &&
				!/\.(?:test|spec)\.[tj]s$/.test(e.name)
			)
				out.push(p);
		}
	};
	walk(dir);
	return out.sort();
}

function resolve_spec(spec: string, from: string, src: string): string | null {
	const base = spec.startsWith('$lib')
		? path.join(src, 'lib', spec.slice(4))
		: path.resolve(path.dirname(from), spec);
	for (const c of [
		base,
		`${base}.ts`,
		`${base}.js`,
		path.join(base, 'index.ts'),
		path.join(base, 'index.js')
	]) {
		if (/\.(?:ts|js)$/.test(c) && fs.existsSync(c)) return c;
	}
	const ts = base.replace(/\.js$/, '.ts');
	return fs.existsSync(ts) ? ts : null;
}

/** The app's declaring modules: every module that defines an instance, or imports one (directly)
 *  and calls a declarer on it (§4.3 item 4). Assignments are per request and are not declarations. */
export function declaring_modules(src: string): { file: string; facts: ModuleFacts }[] {
	const files = modules_under(src);
	const facts = new Map(files.map((f) => [f, facts_of(fs.readFileSync(f, 'utf8'))]));
	const instances = new Set(files.filter((f) => facts.get(f)!.defines));
	const out: { file: string; facts: ModuleFacts }[] = [];
	for (const f of files) {
		const x = facts.get(f)!;
		if (instances.has(f)) {
			out.push({ file: f, facts: x });
			continue;
		}
		if (!x.declares) continue;
		const imports_instance = x.imports.some((s) => {
			const r = resolve_spec(s, f, src);
			return r !== null && instances.has(r);
		});
		if (imports_instance) out.push({ file: f, facts: x });
	}
	return out;
}

/** The members module's code (§4.3 item 4): each declaring module, imported on its own, and in dev
 *  the committed catalog snapshot (§17.4). */
export function members_code(root: string, modules: readonly string[], snapshot?: unknown): string {
	const entries = modules.map(
		(f) =>
			`\t${JSON.stringify(path.relative(root, f).split(path.sep).join('/'))}: () => import(${JSON.stringify(f)})`
	);
	const kept = snapshot === undefined ? '' : `export const snapshot = ${JSON.stringify(snapshot)};`;
	return `${dedent`
		export const modules = {
		${entries.join(',\n')}
		};
		${kept}
	`}\n`;
}

/** The inventory (`@ogygia/flags/inventory`): each module that reads members, with its route. */
export function inventory_of(
	root: string,
	routes: string,
	src: string
): { module: string; route?: string; members: string[] }[] {
	const out: { module: string; route?: string; members: string[] }[] = [];
	for (const f of modules_under(src)) {
		const x = facts_of(fs.readFileSync(f, 'utf8'));
		if (!x.reads.length) continue;
		const members = [...new Set(x.reads.flat())].sort();
		const rel = path.relative(routes, f);
		const route = rel.startsWith('..')
			? undefined
			: `/${path.dirname(rel).split(path.sep).join('/')}`.replace(/\/\.$/, '/');
		out.push({
			module: path.relative(root, f).split(path.sep).join('/'),
			...(route ? { route } : {}),
			members
		});
	}
	return out;
}
