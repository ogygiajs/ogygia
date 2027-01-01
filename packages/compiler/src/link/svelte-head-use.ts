import { parse_module, type AstNode } from '../parse/oxc.ts';
import { walk_ast } from '../parse/ast.ts';
import { each_free_reference } from '../free-vars.ts';
import type { SvelteNode } from '../region/ir.ts';

const SVELTE_CLIENT_RE =
	/(?:^|\/)svelte\/(?:src\/)?internal\/client(?:\/index\.js|\/dom\/blocks\/svelte-head\.js)?$|svelte_internal_client/;
const MENTIONS_CLIENT_RE = /internal\/client|svelte_internal_client/;

/**
 * Whether compiled module `code` uses Svelte's `head` (what a `<svelte:head>` compiles to), read by
 * its binding, never by its text: a named import of `head` from `svelte/internal/client` (or from
 * its source file) under any local name, or `head` read off a namespace import of it, or a
 * re-export of `head`. A name that shadows the import (a minified parameter) reads nothing of it, and
 * a string that spells `$.head(` uses nothing. A dynamic import of the runtime counts as a use (what
 * is read off it is not followed), and so does code that does not parse but imports the runtime:
 * the check fails closed.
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
	let loads = false;
	walk_ast(parsed.program, (n) => {
		const from = n.type === 'ImportExpression' ? n.source : undefined;
		if (from?.type === 'Literal' && typeof from.value === 'string')
			loads ||= SVELTE_CLIENT_RE.test(from.value);
	});
	if (loads) return true;
	if (names.size === 0 && spaces.size === 0) return false;
	const skip = new Set(imports);
	let used = false;
	for (const node of parsed.program.body as AstNode[]) {
		if (skip.has(node)) continue;
		each_free_reference(node as SvelteNode, (id, parent) => {
			if (used) return;
			if (names.has(id.name)) used = true;
			else if (!spaces.has(id.name)) return;
			else if (parent?.type === 'MemberExpression' && parent.object === id)
				used = parent.computed
					? parent.property?.type !== 'Literal' || parent.property.value === 'head'
					: parent.property?.name === 'head';
			else used = true;
		});
		if (used) return true;
	}
	return false;
}

function key_name(n: AstNode | undefined): string | undefined {
	return n?.type === 'Literal' ? n.value : n?.name;
}
