import MagicString from 'magic-string';
import type { Plugin } from 'vite';
import { parse_module, type AstNode } from '../parse/oxc.ts';
import { walk_ast } from '../parse/ast.ts';

const SNIPPET_MARK = "[globalThis.Symbol.for('ogygia.snippet')] = true;";
const RENDERER_PARAMS: ReadonlySet<string> = new Set(['$$renderer', '$$payload']);

function default_name(program: AstNode): string | undefined {
	for (const node of program.body as AstNode[]) {
		if (node.type !== 'ExportDefaultDeclaration') continue;
		const d = node.declaration as AstNode | undefined;
		if (d?.type === 'Identifier') return d.name as string;
		if (d?.type === 'FunctionDeclaration') return (d.id?.name as string | undefined) ?? undefined;
	}
	for (const node of program.body as AstNode[]) {
		if (node.type !== 'ExportNamedDeclaration' || node.source) continue;
		for (const s of (node.specifiers ?? []) as AstNode[])
			if ((s.exported?.name ?? s.exported?.value) === 'default' && s.local?.type === 'Identifier')
				return s.local.name as string;
	}
	return undefined;
}

function renderer_fn(n: AstNode | undefined): boolean {
	return (
		(n?.type === 'ArrowFunctionExpression' || n?.type === 'FunctionExpression') &&
		n.params?.[0]?.type === 'Identifier' &&
		RENDERER_PARAMS.has(n.params[0].name as string)
	);
}

function prop_snippet(value: AstNode | undefined): AstNode | undefined {
	if (renderer_fn(value)) return value;
	if (
		value?.type === 'CallExpression' &&
		value.callee?.type === 'MemberExpression' &&
		value.callee.property?.name === 'prevent_snippet_stringification' &&
		renderer_fn(value.arguments?.[0])
	)
		return value.arguments[0];
	return undefined;
}

function raw_snippet_names(program: AstNode): { names: Set<string>; spaces: Set<string> } {
	const names = new Set<string>();
	const spaces = new Set<string>();
	for (const node of program.body as AstNode[]) {
		if (node.type !== 'ImportDeclaration' || node.source?.value !== 'svelte') continue;
		for (const s of (node.specifiers ?? []) as AstNode[]) {
			if (s.type === 'ImportNamespaceSpecifier') spaces.add(s.local.name as string);
			if (
				s.type === 'ImportSpecifier' &&
				(s.imported?.name ?? s.imported?.value) === 'createRawSnippet'
			)
				names.add(s.local.name as string);
		}
	}
	return { names, spaces };
}

/** A server module with every compiled snippet and its component (`markup`: a Svelte module, its
 *  snippet declarations and the snippets it passes as props, such as implicit children) and every
 *  `createRawSnippet` result marked, so a server render tells a snippet from a callback or a
 *  component by the mark, never by calling it; null when there is nothing to mark. */
export function server_marks(
	code: string,
	markup: boolean
): { code: string; map: ReturnType<MagicString['generateMap']> } | null {
	if (!markup && !code.includes('createRawSnippet')) return null;
	const parsed = parse_module(code, 'module.js');
	if (!parsed.ok) return null;
	const program = parsed.program;
	const component = markup ? default_name(program) : undefined;
	const raw = raw_snippet_names(program);
	const s = new MagicString(code);
	const wrap = (n: AstNode) => {
		s.prependRight(
			n.start as number,
			"((s) => ((s[globalThis.Symbol.for('ogygia.snippet')] = true), s))("
		);
		s.appendLeft(n.end as number, ')');
	};
	walk_ast(program, (n) => {
		if (
			markup &&
			n.type === 'FunctionDeclaration' &&
			n.id &&
			n.id.name !== component &&
			n.params?.[0]?.type === 'Identifier' &&
			RENDERER_PARAMS.has(n.params[0].name as string)
		)
			s.appendLeft(n.end as number, `\n${n.id.name as string}${SNIPPET_MARK}`);
		if (markup && n.type === 'Property') {
			const fn = prop_snippet(n.value as AstNode);
			if (fn) wrap(fn);
		}
		if (n.type !== 'CallExpression') return;
		const callee = n.callee as AstNode;
		const named =
			(callee.type === 'Identifier' && raw.names.has(callee.name as string)) ||
			(callee.type === 'MemberExpression' &&
				callee.object?.type === 'Identifier' &&
				raw.spaces.has(callee.object.name as string) &&
				callee.property?.name === 'createRawSnippet');
		if (named) wrap(n);
	});
	if (component !== undefined)
		s.append(`\n${component}[globalThis.Symbol.for('ogygia.component')] = true;\n`);
	if (!s.hasChanged()) return null;
	return { code: s.toString(), map: s.generateMap({ hires: 'boundary' }) };
}

/** The `ogygia:server-marks` post plugin: marks the snippets of each server module (`.svelte`, the
 *  markup extensions `markup_exts` names, and scripts that make raw snippets). */
export function server_marks_plugin(markup_exts: () => readonly string[]): Plugin {
	return {
		name: 'ogygia:server-marks',
		enforce: 'post',
		transform(code, id, options) {
			const env = this.environment;
			const server = env
				? env.name === 'ssr' || env.config?.consumer === 'server'
				: options?.ssr === true;
			if (!server) return null;
			const file = id.split('?')[0]!;
			if (file.endsWith('.svelte') || markup_exts().some((ext) => file.endsWith(ext)))
				return server_marks(code, true);
			if (/\.[cm]?[jt]sx?$/.test(file)) return server_marks(code, false);
			return null;
		}
	};
}
