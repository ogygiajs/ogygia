import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { BuildCache } from '@ogygia/compiler';
import { file_stamps, files_unchanged } from './file-stamps.ts';

type TS = typeof import('typescript');
let ts_mod: TS | null = null;
async function loadTs(): Promise<TS> {
	if (!ts_mod) {
		const m = await import('typescript');
		ts_mod = (m as { default?: TS }).default ?? (m as unknown as TS);
	}
	return ts_mod;
}

const require_ = createRequire(import.meta.url);
const NODE_MODULES = `${path.sep}node_modules${path.sep}`;

/** The packages the reference documents (`> MODULE: <package>[/<subpath>]`). */
const DOCUMENTED_PACKAGES = [
	'ogygia',
	'@ogygia/content',
	'@ogygia/image',
	'@ogygia/router',
	'@ogygia/flags',
	'@ogygia/federation',
	'@ogygia/postrender',
	'@ogygia/datashake',
	'@ogygia/rewrite',
	'@ogygia/devtools',
	'@ogygia/insights',
	'@ogygia/bake',
	'@ogygia/barrels',
	'@ogygia/jumpstart',
	'@ogygia/testing',
	'@ogygia/tsdown-plugin-svelte'
];
/** Packages whose types the documented ones re-export (`ogygia` is a thin shell over core). */
const TYPE_SOURCES = [...DOCUMENTED_PACKAGES, '@ogygia/core'];

/** A package root — resolve the entry (the export map hides `./package.json`), walk up. A package the
 *  docs do not depend on directly (core) resolves from `ogygia`, which does. */
const pkg_roots = new Map<string, string>();
export function packageRoot(name = 'ogygia'): string {
	const hit = pkg_roots.get(name);
	if (hit) return hit;
	// A package with only subpath exports (no `.`) can't be resolved by name: find its folder on the
	// node_modules lookup paths instead.
	for (const base of require_.resolve.paths(name) ?? []) {
		const pj = path.join(base, name, 'package.json');
		if (fs.existsSync(pj) && JSON.parse(fs.readFileSync(pj, 'utf8')).name === name) {
			const dir = fs.realpathSync(path.dirname(pj));
			pkg_roots.set(name, dir);
			return dir;
		}
	}
	let entry: string;
	try {
		entry = require_.resolve(name);
	} catch {
		entry = createRequire(path.join(packageRoot('ogygia'), 'package.json')).resolve(name);
	}
	let dir = path.dirname(entry);
	for (let i = 0; i < 6; i++) {
		const pj = path.join(dir, 'package.json');
		if (fs.existsSync(pj) && JSON.parse(fs.readFileSync(pj, 'utf8')).name === name) {
			pkg_roots.set(name, dir);
			return dir;
		}
		dir = path.dirname(dir);
	}
	throw new Error(`[api-ref] could not locate the ${name} package root.`);
}

/** `@ogygia/content/server` → `@ogygia/content`; `ogygia/vite` → `ogygia`. */
function packageNameOf(moduleId: string): string {
	const parts = moduleId.split('/');
	return moduleId.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

type ExportMap = Record<string, { types?: string } | string>;

/** Module id (`@ogygia/content/server`) → the export map's `types` file, absolute. A package whose
 *  in-repo `types` names its source (`./src/index.ts`) names the shipped declarations in
 *  `publishConfig.exports`, and the reference documents what ships. */
export function dtsPathFor(moduleId: string): string | null {
	const name = packageNameOf(moduleId);
	const root = packageRoot(name);
	const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as {
		exports?: ExportMap;
		publishConfig?: { exports?: ExportMap };
	};
	const sub = moduleId === name ? '.' : `./${moduleId.slice(name.length + 1)}`;
	const types_of = (map: ExportMap | undefined) => {
		const entry = map?.[sub];
		return typeof entry === 'object' && entry?.types ? entry.types : null;
	};
	let types = types_of(pkg.exports);
	if (!types || !/\.d\.[cm]?ts$/.test(types)) types = types_of(pkg.publishConfig?.exports) ?? types;
	if (!types) return null;
	const abs = path.join(root, types);
	return fs.existsSync(abs) ? abs : null;
}

export type ApiMember = { name: string; text: string; doc: string };
export type ApiExport = {
	name: string;
	kind: 'function' | 'class' | 'interface' | 'type' | 'const' | 'component' | 'other';
	/** Declaration text (JSDoc stripped; overloads joined). For interface/class: the header line. */
	text: string;
	/** JSDoc prose — markdown, verbatim (the house style writes real markdown with fences). */
	doc: string;
	params: Array<{ name: string; doc: string }>;
	examples: string[];
	returns?: string;
	deprecated?: string;
	/** Interface / class members, each with its own signature + prose. */
	members: ApiMember[];
};

export type ApiModule = { id: string; exports: ApiExport[]; files: string[] };

type KeptModule = { mod: ApiModule; deps: string[]; stamps: number[] };

const memo = new Map<string, { key: string; kept: KeptModule }>();
const kept_modules = new BuildCache<KeptModule>('api-ref');
const TS_VERSION: string = JSON.parse(
	fs.readFileSync(require_.resolve('typescript/package.json'), 'utf8')
).version;
const EXTRACTOR = createHash('sha256')
	.update(fs.readFileSync(import.meta.filename))
	.update(`\0${TS_VERSION}`)
	.digest('hex');

/** Where `moduleId`'s reference is kept in the build cache, for the d.ts `stamp`, this extractor's
 *  own code and the TypeScript version: a dev server started again reads it back with no TypeScript
 *  program, while the files it was read from are unchanged. */
export function api_key(moduleId: string, stamp: string): string {
	return createHash('sha256')
		.update(`${EXTRACTOR}\0${moduleId}\0${stamp}`)
		.digest('hex')
		.slice(0, 40);
}

function distStamp(): string {
	let h = 2166136261;
	const mix = (s: string) => {
		for (let i = 0; i < s.length; i++) {
			h ^= s.charCodeAt(i);
			h = Math.imul(h, 16777619);
		}
	};
	const walk = (dir: string) => {
		let entries: fs.Dirent[];
		try {
			entries = fs.readdirSync(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const e of entries) {
			const p = path.join(dir, e.name);
			if (e.isDirectory()) walk(p);
			else if (e.name.endsWith('.d.ts')) {
				const st = fs.statSync(p);
				mix(`${p}:${st.mtimeMs}:${st.size}`);
			}
		}
	};
	for (const name of TYPE_SOURCES) walk(path.join(packageRoot(name), 'dist'));
	return (h >>> 0).toString(36);
}

/** The d.ts stamp, read once until {@link DistStamp.forget}: its owner forgets it when a build
 *  starts and when a d.ts changes. */
export class DistStamp {
	#value: string | null = null;

	read(): string {
		return (this.#value ??= distStamp());
	}

	forget(): void {
		this.#value = null;
	}
}

function stripDeclare(text: string): string {
	return text
		.replace(/^export\s+declare\s+/, '')
		.replace(/^declare\s+/, '')
		.replace(/^export\s+/, '');
}

/** Drop JSDoc blocks from a declaration's text (members carry their prose separately). */
function stripJsdoc(text: string): string {
	return text
		.replace(/^[ \t]*\/\*\*[\s\S]*?\*\/[ \t]*\r?\n/gm, '')
		.replace(/\n{3,}/g, '\n\n')
		.trim();
}

export async function extractModule(moduleId: string, stamp: DistStamp): Promise<ApiModule> {
	const entry = dtsPathFor(moduleId);
	if (!entry)
		throw new Error(
			`[api-ref] no types entry for '${moduleId}' in ${packageNameOf(moduleId)}'s export map.`
		);
	const key = stamp.read();
	const hit = memo.get(moduleId);
	if (hit && hit.key === key && files_unchanged(hit.kept.deps, hit.kept.stamps))
		return hit.kept.mod;
	const kept = kept_modules.get(api_key(moduleId, key));
	if (kept && files_unchanged(kept.deps, kept.stamps)) {
		memo.set(moduleId, { key, kept });
		return kept.mod;
	}

	const ts = await loadTs();
	const program = ts.createProgram([entry], {
		target: ts.ScriptTarget.ESNext,
		module: ts.ModuleKind.ESNext,
		moduleResolution: ts.ModuleResolutionKind.Bundler,
		allowArbitraryExtensions: true, // resolves `./Region.svelte` → `Region.svelte.d.ts`
		skipLibCheck: true,
		noEmit: true
	});
	const checker = program.getTypeChecker();
	const sf = program.getSourceFile(entry);
	if (!sf) throw new Error(`[api-ref] could not load ${entry}`);
	const module_symbol = checker.getSymbolAtLocation(sf);
	if (!module_symbol) throw new Error(`[api-ref] ${entry} has no module symbol (no exports?)`);

	const out: ApiExport[] = [];
	for (const raw of checker.getExportsOfModule(module_symbol)) {
		const symbol = raw.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(raw) : raw;
		const decls = symbol.declarations ?? [];
		const decl = decls[0];
		if (!decl) continue;
		const decl_file = decl.getSourceFile().fileName;

		const kind: ApiExport['kind'] = decl_file.endsWith('.svelte.d.ts')
			? 'component'
			: ts.isFunctionDeclaration(decl) || ts.isMethodDeclaration(decl)
				? 'function'
				: ts.isClassDeclaration(decl)
					? 'class'
					: ts.isInterfaceDeclaration(decl)
						? 'interface'
						: ts.isTypeAliasDeclaration(decl)
							? 'type'
							: ts.isVariableDeclaration(decl)
								? typeof checker.getTypeOfSymbolAtLocation(symbol, decl).getCallSignatures?.()
										?.length === 'number' &&
									checker.getTypeOfSymbolAtLocation(symbol, decl).getCallSignatures().length > 0
									? 'function'
									: 'const'
								: 'other';

		let text: string;
		let members: ApiMember[] = [];
		if (ts.isInterfaceDeclaration(decl) || ts.isClassDeclaration(decl)) {
			const full = stripDeclare(decl.getText());
			text = `${full.slice(0, full.indexOf('{')).trim()} {/*…*/}`;
			const container = decl as import('typescript').InterfaceDeclaration;
			const overloads = new Map<string, { member: ApiMember; texts: string[] }>();
			for (const m of container.members) {
				if (
					ts.isConstructorDeclaration(m) &&
					ts.getCombinedModifierFlags(m) & ts.ModifierFlags.Private
				)
					continue;
				const name = ts.isConstructorDeclaration(m)
					? 'constructor'
					: ((m.name && ts.isIdentifier(m.name) ? m.name.text : m.name?.getText()) ?? '');
				if (!name || name.startsWith('__') || name.startsWith('#')) continue;
				const msym = (m as unknown as { symbol?: import('typescript').Symbol }).symbol;
				const mdoc = msym ? ts.displayPartsToString(msym.getDocumentationComment(checker)) : '';
				const mtext = stripJsdoc(stripDeclare(m.getText()));
				// (a method's overloads are one member: one heading, their signatures together)
				const same = overloads.get(name);
				if (same) {
					same.texts.push(mtext);
					if (!same.member.doc) same.member.doc = mdoc;
					continue;
				}
				const member: ApiMember = { name, text: mtext, doc: mdoc };
				overloads.set(name, { member, texts: [mtext] });
				members.push(member);
			}
			for (const { member, texts } of overloads.values()) member.text = texts.join('\n');
		} else if (kind === 'function') {
			text = decls
				.filter((d) => ts.isFunctionDeclaration(d) || ts.isVariableDeclaration(d))
				.map((d) =>
					ts.isVariableDeclaration(d)
						? `const ${stripJsdoc(stripDeclare(d.getText()))}`
						: stripJsdoc(stripDeclare(d.getText()))
				)
				.join('\n');
		} else if (kind === 'component') {
			text = `import ${symbol.name} from '${moduleId}';`;
		} else if (ts.isVariableDeclaration(decl)) {
			text = `const ${stripJsdoc(stripDeclare(decl.getText()))}`;
		} else {
			text = stripJsdoc(stripDeclare(decl.getText()));
		}

		const doc = ts.displayPartsToString(symbol.getDocumentationComment(checker));
		const tags = symbol.getJsDocTags(checker);
		const tag_text = (t: { text?: readonly { text: string }[] }) =>
			(t.text ?? []).map((p) => p.text).join('');
		const params = tags
			.filter((t) => t.name === 'param')
			.map((t) => {
				const whole = tag_text(t);
				const m = /^(\S+)\s*(?:—|-)?\s*([\s\S]*)$/.exec(whole.trim());
				return { name: m?.[1] ?? '', doc: (m?.[2] ?? '').trim() };
			})
			.filter((p) => p.name && p.doc);
		const examples = tags.filter((t) => t.name === 'example').map((t) => tag_text(t).trim());
		const returns = tags.find((t) => t.name === 'returns');
		const deprecated = tags.find((t) => t.name === 'deprecated');

		out.push({
			name: symbol.name,
			kind,
			text,
			doc,
			params,
			examples,
			returns: returns ? tag_text(returns).trim() : undefined,
			deprecated: deprecated ? tag_text(deprecated).trim() || 'Deprecated.' : undefined,
			members
		});
	}

	const rank = { function: 0, component: 1, class: 2, const: 3, interface: 4, type: 5, other: 6 };
	out.sort((a, b) => rank[a.kind] - rank[b.kind] || a.name.localeCompare(b.name));

	const deps = program
		.getSourceFiles()
		.filter((f) => !program.isSourceFileDefaultLibrary(f))
		.map((f) => path.resolve(f.fileName));
	const files = deps.filter((f) => !f.includes(NODE_MODULES));

	const fresh: KeptModule = {
		mod: { id: moduleId, exports: out, files },
		deps,
		stamps: file_stamps(deps)
	};
	memo.set(moduleId, { key, kept: fresh });
	kept_modules.set(api_key(moduleId, key), fresh);
	return fresh.mod;
}
