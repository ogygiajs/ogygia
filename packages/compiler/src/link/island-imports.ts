/**
 * What a module imports at run time: the one import reader, for the island closure walk
 * (`Compiler.mark_island_closure`) and the prescan's facts (a plugin's prescan hook, the router's
 * modules and their CSS roots: those take only the eager imports, since a router CSS root is
 * imported when the router starts). Its static imports and re-exports (`export {} from '…'` too), its
 * bare `import '…'`s, and each `import()` of a literal specifier. An import inside a comment or a
 * component's markup text is no import, and neither is a whole `import type` or `export type`
 * statement: the bundler never loads either. An import whose names are each `type` is followed,
 * since `verbatimModuleSyntax` keeps it as a bare import (following one the bundler drops only
 * marks more island code). A script is read from oxc's import record, a component from its parse
 * (its scripts and its template, where `{#await import('…')}` may sit).
 *
 * What it cannot see the bundler still loads: an `import()` of a computed specifier, a glob, and an
 * import a transform or a macro writes. It says so for the first two (`unseen`), and the walk then
 * counts the module as code it cannot follow. Each joins the island graph when it resolves; the
 * client build's end checks the marks against what island code reached (`island_marks_missed`), and
 * the `island_graph_late` rule fails a rules build where one joins after its client transform.
 *
 * @packageDocumentation
 */
import { walk } from 'estree-walker';
import { module_record, type AstNode } from '../parse/oxc.ts';
import { parse_roots } from '../parse/roots.ts';
import { component_blocks, type ComponentBlock } from '../parse/scan.ts';

const IMPORT_SPEC_G =
	/\bfrom\s*['"]([^'"\n]+)['"]|\bimport\s*['"]([^'"\n]+)['"]|\bimport\s*\(\s*['"]([^'"\n]+)['"]/g;
export const LITERAL_SPEC_RE: RegExp = /^(?:'([^'\\]*)'|"([^"\\]*)"|`([^`\\$]*)`)$/;
const DYNAMIC_IMPORT_RE = /\bimport\s*\(/;
const GLOB_RE = /\bimport\.meta\.glob\b/;
const EMPTY_REEXPORT_RE = /\bexport\s*\{\s*(?:\/\*[\s\S]*?\*\/\s*|\/\/[^\n]*\n\s*)*\}\s*from\b/;
const TYPE_IMPORT_RE = /^import\s+type\b/;
const TYPE_EXPORT_RE = /^export\s+type\b/;

/** What a module imports at run time, as {@link module_imports} reads it. */
export interface ModuleImports {
	/** Every specifier it loads, each once. */
	readonly all: readonly string[];
	/** Those it loads with itself: static imports, re-exports, bare imports (no `import()`). */
	readonly eager: readonly string[];
	/** It did not parse, so its imports were read from its text: one in a string or a comment may
	 *  be among them, and one may be missed. */
	readonly from_text: boolean;
	/** It may load a module its text does not name: an `import()` of a computed specifier, an
	 *  `import.meta.glob`, or imports read from its text. */
	readonly unseen: boolean;
}

/** The specifiers `src` (the module at `file`) imports at run time, each once. */
export function island_imports(src: string, file: string): string[] {
	return [...module_imports(src, file).all];
}

/** What `src` (the module at `file`) imports at run time. */
export function module_imports(src: string, file: string): ModuleImports {
	const found = new Found();
	const read = file.endsWith('.svelte')
		? component_imports(src, file, found)
		: script_imports(src, file, found);
	if (!read) spelled_imports(src, found.clear());
	return {
		all: [...found.all],
		eager: [...found.eager],
		from_text: !read,
		unseen: !read || found.computed || GLOB_RE.test(src)
	};
}

class Found {
	all = new Set<string>();
	eager = new Set<string>();
	computed = false;

	add(spec: string, eager: boolean): void {
		this.all.add(spec);
		if (eager) this.eager.add(spec);
	}

	clear(): this {
		this.all.clear();
		this.eager.clear();
		this.computed = false;
		return this;
	}
}

function script_imports(src: string, file: string, out: Found): boolean {
	const parsed = module_record(src, file);
	if (!parsed) return false;
	const record = parsed.module;
	for (const imp of record.staticImports)
		if (!type_only(src, imp, TYPE_IMPORT_RE)) out.add(imp.moduleRequest.value, true);
	for (const exp of record.staticExports) {
		if (type_only(src, exp, TYPE_EXPORT_RE)) continue;
		for (const e of exp.entries) if (e.moduleRequest) out.add(e.moduleRequest.value, true);
	}
	if (EMPTY_REEXPORT_RE.test(src))
		for (const node of parsed.program.body as AstNode[]) {
			const spec = empty_reexport(node);
			if (spec !== null) out.add(spec, true);
		}
	for (const dyn of record.dynamicImports) {
		const m = LITERAL_SPEC_RE.exec(src.slice(dyn.moduleRequest.start, dyn.moduleRequest.end));
		if (m) out.add(m[1] ?? m[2] ?? m[3], false);
		else out.computed = true;
	}
	return true;
}

function empty_reexport(node: AstNode): string | null {
	if (node.type !== 'ExportNamedDeclaration' || node.exportKind === 'type') return null;
	if (node.specifiers?.length !== 0 || node.declaration) return null;
	return literal(node.source);
}

function type_only(
	src: string,
	stmt: { start: number; end: number; entries: readonly { isType: boolean }[] },
	head: RegExp
): boolean {
	for (const e of stmt.entries) if (!e.isType) return false;
	return head.test(src.slice(stmt.start, stmt.end));
}

function component_imports(src: string, file: string, out: Found): boolean {
	const blocks = component_blocks(src);
	const scripts: ComponentBlock[] = [];
	let instance = 0;
	let markup = '';
	let at = 0;
	for (const b of blocks) {
		markup += src.slice(at, b.open);
		at = b.close;
		if (b.kind !== 'script') continue;
		scripts.push(b);
		if (!b.module) instance++;
	}
	if (scripts.length - instance > 1 || instance > 1)
		return parsed_component_imports(src, file, out);
	if (DYNAMIC_IMPORT_RE.test(markup + src.slice(at)))
		return parsed_component_imports(src, file, out);
	for (const b of scripts) {
		const lang = b.lang === 'ts' || b.lang === 'typescript' ? 'ts' : 'js';
		if (!script_imports(src.slice(b.start, b.end), `${file}.${lang}`, out))
			return parsed_component_imports(src, file, out.clear());
	}
	return true;
}

function parsed_component_imports(src: string, file: string, out: Found): boolean {
	const roots = parse_roots(src, file, 'svelte');
	if (!roots) return false;
	for (const root of roots)
		walk(root as never, {
			enter(n) {
				const node = n as unknown as AstNode;
				const spec = runtime_spec(node);
				if (spec !== null) out.add(spec, node.type !== 'ImportExpression');
				else if (node.type === 'ImportExpression') out.computed = true;
			}
		});
	return true;
}

function runtime_spec(node: AstNode): string | null {
	switch (node.type) {
		case 'ImportDeclaration':
			return node.importKind === 'type' ? null : literal(node.source);
		case 'ExportAllDeclaration':
		case 'ExportNamedDeclaration':
			return node.exportKind === 'type' ? null : literal(node.source);
		case 'ImportExpression':
			return literal(node.source);
		default:
			return null;
	}
}

function literal(n: AstNode | null | undefined): string | null {
	if (!n) return null;
	if (n.type === 'Literal' && typeof n.value === 'string') return n.value;
	if (n.type === 'TemplateLiteral' && n.expressions?.length === 0)
		return n.quasis?.[0]?.value?.cooked ?? null;
	return null;
}

function spelled_imports(src: string, out: Found): void {
	for (const m of src.matchAll(IMPORT_SPEC_G)) {
		const spec = m[1] || m[2] || m[3];
		if (spec) out.add(spec, !m[3]);
	}
}
