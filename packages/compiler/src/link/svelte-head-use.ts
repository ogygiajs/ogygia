import { parse_module, type AstNode } from '../parse/oxc.ts';
import { walk_ast } from '../parse/ast.ts';

const SVELTE_CLIENT_RE =
	/(?:^|\/)svelte\/(?:src\/)?internal\/client(?:\/index\.js)?$|svelte_internal_client/;
const MENTIONS_CLIENT_RE = /internal\/client|svelte_internal_client/;

/**
 * Whether compiled module `code` uses Svelte's `head` (what a `<svelte:head>` compiles to), read by
 * its binding, never by its text: a named import of `head` from `svelte/internal/client` under any
 * local name, or `head` read off a namespace import of it, or a re-export of `head`. A string that
 * spells `$.head(` uses nothing. Code that does not parse, but imports Svelte's client runtime, counts
 * as a use: the check fails closed.
 */
export function uses_svelte_head(code: string): boolean {
	if (!MENTIONS_CLIENT_RE.test(code)) return false;
	const parsed = parse_module(code, 'island-code.js');
	if (!parsed.ok) return true;
	const names = new Set<string>();
	const spaces = new Set<string>();
	const imports: AstNode[] = [];
	for (const node of parsed.program.body as AstNode[]) {
		const from = node.source?.value;
		if (typeof from !== 'string' || !SVELTE_CLIENT_RE.test(from)) continue;
		if (node.type === 'ExportAllDeclaration') return true;
		for (const s of (node.specifiers ?? []) as AstNode[]) {
			if (node.type === 'ExportNamedDeclaration') {
				if (key_name(s.local) === 'head') return true;
			} else if (s.type === 'ImportNamespaceSpecifier') spaces.add(s.local.name);
			else if (s.type === 'ImportSpecifier' && key_name(s.imported) === 'head')
				names.add(s.local.name);
		}
		if (node.type === 'ImportDeclaration') imports.push(node);
	}
	if (names.size === 0 && spaces.size === 0) return false;
	const skip = new Set(imports);
	const read_off = new WeakSet<AstNode>();
	let used = false;
	for (const node of parsed.program.body as AstNode[]) {
		if (skip.has(node)) continue;
		walk_ast(node, (n) => {
			if (used) return;
			if (
				n.type === 'MemberExpression' &&
				n.object?.type === 'Identifier' &&
				spaces.has(n.object.name)
			) {
				read_off.add(n.object);
				used = n.computed
					? n.property?.type !== 'Literal' || n.property.value === 'head'
					: n.property?.name === 'head';
			} else if (n.type === 'Identifier')
				used = names.has(n.name) || (spaces.has(n.name) && !read_off.has(n));
		});
		if (used) return true;
	}
	return false;
}

function key_name(n: AstNode | undefined): string | undefined {
	return n?.type === 'Literal' ? n.value : n?.name;
}
