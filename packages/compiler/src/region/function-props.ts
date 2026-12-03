import { collect_pattern_names } from '../free-vars.ts';
import { OgygiaError } from '../messages.ts';
import type { SvelteNode } from './ir.ts';

const TEMPLATE_CHILDREN: readonly string[] = [
	'consequent',
	'alternate',
	'body',
	'fallback',
	'pending',
	'then',
	'catch',
	'fragment'
];

/**
 * Refuses a function written into an island's props, where the build can see it: an inline
 * `() => …` or `function () {}`, or a name the host's script binds to one (and no template block
 * shadows). A function cannot cross into an island; at runtime it would be taken for a snippet.
 * `is_island` says which component tags are wake islands.
 */
export function reject_function_props(
	fragment: SvelteNode[],
	scripts: SvelteNode[][],
	is_island: (tag: string) => boolean,
	host: string
): void {
	walk(fragment, new Set(), { functions: script_functions(scripts), is_island, host });
}

interface Walk {
	functions: ReadonlySet<string>;
	is_island: (tag: string) => boolean;
	host: string;
}

function walk(nodes: SvelteNode[], shadowed: ReadonlySet<string>, w: Walk): void {
	let scope = shadowed;
	for (const node of nodes ?? []) {
		if (node.type === 'ConstTag') {
			scope = with_names(
				scope,
				(node.declaration?.declarations ?? []).map((d: SvelteNode) => d.id)
			);
			continue;
		}
		if (node.type === 'Component' && w.is_island(String(node.name ?? '')))
			check_island(node, scope, w);
		const inner = with_names(scope, bound_by(node));
		for (const k of TEMPLATE_CHILDREN) if (node[k]?.nodes) walk(node[k].nodes, inner, w);
	}
}

function check_island(node: SvelteNode, shadowed: ReadonlySet<string>, w: Walk): void {
	for (const attr of node.attributes ?? []) {
		if (attr.type !== 'Attribute') continue;
		const value = Array.isArray(attr.value) ? null : attr.value;
		const expr = value?.type === 'ExpressionTag' ? value.expression : null;
		if (!expr) continue;
		const inline = expr.type === 'ArrowFunctionExpression' || expr.type === 'FunctionExpression';
		const named =
			expr.type === 'Identifier' && w.functions.has(expr.name) && !shadowed.has(expr.name);
		if (inline || named)
			throw new OgygiaError('region_function_prop', {
				host: w.host,
				tag: String(node.name),
				prop: String(attr.name)
			});
	}
}

function bound_by(node: SvelteNode): SvelteNode[] {
	switch (node.type) {
		case 'EachBlock':
			return [node.context, node.index ? { type: 'Identifier', name: node.index } : null];
		case 'AwaitBlock':
			return [node.value, node.error];
		case 'SnippetBlock':
			return node.parameters ?? [];
		case 'Component':
			return (node.attributes ?? [])
				.filter((a: SvelteNode) => a.type === 'LetDirective')
				.map((a: SvelteNode) => a.expression ?? { type: 'Identifier', name: a.name });
		default:
			return [];
	}
}

function with_names(scope: ReadonlySet<string>, patterns: SvelteNode[]): ReadonlySet<string> {
	if (!patterns.some(Boolean)) return scope;
	const out = new Set(scope);
	for (const p of patterns) collect_pattern_names(p, out);
	return out;
}

function script_functions(scripts: SvelteNode[][]): ReadonlySet<string> {
	const out = new Set<string>();
	for (const body of scripts)
		for (const top of body) {
			const stmt = top.type === 'ExportNamedDeclaration' ? top.declaration : top;
			if (stmt?.type === 'FunctionDeclaration' && stmt.id) out.add(stmt.id.name);
			else if (stmt?.type === 'VariableDeclaration')
				for (const d of stmt.declarations ?? [])
					if (
						d.id?.type === 'Identifier' &&
						(d.init?.type === 'ArrowFunctionExpression' || d.init?.type === 'FunctionExpression')
					)
						out.add(d.id.name);
		}
	return out;
}
