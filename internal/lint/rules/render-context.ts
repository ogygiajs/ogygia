// ── ogygia/render-context ─────────────────────────────────────────────────
// Every `svelte/server` `render()` in packages/core/src passes a `context` from
// server/kit-context.ts: otherwise federated and held regions lose the page store (#2976).

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Context, Node } from './shared.ts';

const CORE_SOURCE = /(^|\/)packages\/core\/src\//;
const SVELTE_SERVER = 'svelte/server';
const KIT_CONTEXT_MODULE = /(^|\/)kit-context(\.[cm]?[jt]s)?$/;
const KIT_PRODUCERS = new Set(['kit_render_context', 'held_root_context']);
const MESSAGE_RENDER_CONTEXT =
	'Every `svelte/server` `render()` in packages/core/src passes a `context` from server/kit-context.ts (`kit_render_context()` or `held_root_context()`, directly or through a helper): otherwise federated and held regions lose the page store (#2976).';

type Binding = { source: string; imported: string };
type Decl = {
	name: string;
	value: Node | null;
	scope: Node;
	reassigned: boolean;
	derived: boolean;
};

function name_of(node: unknown): string | undefined {
	const n = node as { type?: string; name?: string; value?: unknown } | undefined;
	if (!n) return undefined;
	if (n.type === 'Identifier') return n.name;
	if (n.type === 'Literal' && typeof n.value === 'string') return n.value;
	return undefined;
}

function clean(node: unknown): Node | null {
	let n = node as Node | null | undefined;
	while (n) {
		if (
			n.type === 'ParenthesizedExpression' ||
			n.type === 'TSAsExpression' ||
			n.type === 'TSSatisfiesExpression' ||
			n.type === 'TSNonNullExpression' ||
			n.type === 'ChainExpression'
		) {
			n = n.expression as Node;
			continue;
		}
		return n;
	}
	return null;
}

function unwrap_import(node: unknown): Node | null {
	let n = clean(node);
	while (n?.type === 'AwaitExpression') n = clean(n.argument);
	return n;
}

function is_svelte_server_import(node: unknown): boolean {
	const n = unwrap_import(node);
	return n?.type === 'ImportExpression' && name_of(n.source) === SVELTE_SERVER;
}

function static_key(node: Node | undefined): string | undefined {
	if (!node || node.computed) return undefined;
	return name_of(node.key);
}

/** The property name of a MemberExpression, computed string or not. */
function property_name(node: Node | undefined): string | undefined {
	if (!node || node.type !== 'MemberExpression') return undefined;
	if (!node.computed) return name_of(node.property);
	const property = clean(node.property);
	if (property?.type === 'Literal' && typeof property.value === 'string') return property.value;
	if (property?.type === 'TemplateLiteral') {
		const expressions = property.expressions as Node[] | undefined;
		if (expressions && expressions.length > 0) return undefined;
		const quasis = property.quasis as { value?: { cooked?: string } }[] | undefined;
		return quasis?.[0]?.value?.cooked;
	}
	return undefined;
}

/** Comments replaced by spaces, strings kept intact. */
function strip_comments(text: string): string {
	const parts: string[] = [];
	let i = 0;
	while (i < text.length) {
		const c = text[i];
		const next = text[i + 1];
		if (c === '/' && next === '/') {
			parts.push('  ');
			i += 2;
			while (i < text.length && text[i] !== '\n') {
				parts.push(' ');
				i++;
			}
			continue;
		}
		if (c === '/' && next === '*') {
			parts.push('  ');
			i += 2;
			while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) {
				parts.push(text[i] === '\n' ? '\n' : ' ');
				i++;
			}
			if (i < text.length) {
				parts.push('  ');
				i += 2;
			}
			continue;
		}
		if (c === '"' || c === "'" || c === '`') {
			const quote = c;
			parts.push(c);
			i++;
			while (i < text.length) {
				const ch = text[i];
				parts.push(ch);
				i++;
				if (ch === '\\' && i < text.length) {
					parts.push(text[i]);
					i++;
					continue;
				}
				if (ch === quote) break;
			}
			continue;
		}
		parts.push(c);
		i++;
	}
	return parts.join('');
}

/** String and template contents replaced by spaces; comments must already be stripped. */
function strip_strings(text: string): string {
	const parts: string[] = [];
	let i = 0;
	while (i < text.length) {
		const c = text[i];
		if (c === '"' || c === "'" || c === '`') {
			const quote = c;
			parts.push(' ');
			i++;
			while (i < text.length) {
				const ch = text[i];
				if (ch === '\\') {
					parts.push('  ');
					i += 2;
					continue;
				}
				if (ch === quote) {
					parts.push(' ');
					i++;
					break;
				}
				parts.push(ch === '\n' ? '\n' : ' ');
				i++;
			}
			continue;
		}
		parts.push(c);
		i++;
	}
	return parts.join('');
}

/** The brace-matched body starting at `open`. */
function brace_block(text: string, open: number): string {
	let depth = 0;
	for (let i = open; i < text.length; i++) {
		if (text[i] === '{') depth++;
		else if (text[i] === '}') {
			depth--;
			if (depth === 0) return text.slice(open, i + 1);
		}
	}
	return text.slice(open);
}

/** The source of the function or arrow assigned to `name` in `text`, when found. */
function function_body(text: string, name: string): string | null {
	const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	const fn = new RegExp(`\\bfunction\\s+${escaped}\\s*\\(`).exec(text);
	if (fn) {
		const open = text.indexOf('{', fn.index + fn[0].length);
		if (open !== -1) return brace_block(text, open);
	}
	const arrow = new RegExp(`\\b(?:const|let|var)\\s+${escaped}\\b[^=]*=`).exec(text);
	if (arrow) {
		const rest = text.slice(arrow.index + arrow[0].length);
		const brace = rest.indexOf('{');
		const semi = rest.indexOf(';');
		if (brace !== -1 && (semi === -1 || brace < semi)) return brace_block(rest, brace);
		return rest.slice(0, semi === -1 ? rest.length : semi);
	}
	return null;
}

const module_cache = new Map<string, string | null>();
const helper_cache = new Map<string, boolean>();

function module_text(file: string): string | null {
	if (!module_cache.has(file)) {
		try {
			module_cache.set(file, readFileSync(file, 'utf8'));
		} catch {
			module_cache.set(file, null);
		}
	}
	return module_cache.get(file) ?? null;
}

function resolve_module(from_file: string, source: string): string | null {
	if (!source.startsWith('.')) return null;
	const base = path.resolve(path.dirname(from_file), source);
	for (const candidate of [
		base,
		`${base}.ts`,
		`${base}.js`,
		`${base}.mts`,
		`${base}.cts`,
		`${base}/index.ts`
	])
		if (existsSync(candidate)) return candidate;
	return null;
}

/** Whether the imported helper `name` derives its return from a kit-context producer. */
function helper_uses_kit(from_file: string, source: string, name: string): boolean {
	const file = resolve_module(from_file, source);
	if (!file) return false;
	const key = `${file}#${name}`;
	const cached = helper_cache.get(key);
	if (cached !== undefined) return cached;
	let ok = false;
	const text = module_text(file);
	if (text) {
		const no_comments = strip_comments(text);
		const cleaned = strip_strings(no_comments);
		const imports_kit =
			/(?:^|[;\n])\s*import\b[^;]*?\bfrom\s*['"][^'"]*kit-context(?:\.[cm]?[jt]s)?['"]/.test(
				no_comments
			);
		const body = function_body(cleaned, name);
		ok = imports_kit && body !== null && /\b(kit_render_context|held_root_context)\s*\(/.test(body);
	}
	helper_cache.set(key, ok);
	return ok;
}

/** All return expressions of `fn`, skipping nested functions. */
function return_arguments(fn: Node): Node[] {
	const out: Node[] = [];
	const body = fn.body as Node | undefined;
	if (!body) return out;
	if (body.type !== 'BlockStatement') {
		out.push(body);
		return out;
	}
	const visit = (node: unknown): void => {
		if (!node || typeof node !== 'object') return;
		if (Array.isArray(node)) {
			for (const x of node) visit(x);
			return;
		}
		const n = node as Node;
		if (typeof n.type !== 'string') return;
		if (
			n.type === 'FunctionDeclaration' ||
			n.type === 'FunctionExpression' ||
			n.type === 'ArrowFunctionExpression'
		)
			return;
		if (n.type === 'ReturnStatement' && n.argument) out.push(n.argument as Node);
		for (const [key, value] of Object.entries(n)) {
			if (key === 'parent' || key === 'loc' || key === 'range' || key === 'start' || key === 'end')
				continue;
			if (value && typeof value === 'object') visit(value);
		}
	};
	visit(body);
	return out;
}

const FUNCTION_TYPES = new Set([
	'FunctionDeclaration',
	'FunctionExpression',
	'ArrowFunctionExpression'
]);
const SCOPE_TYPES = new Set([
	'Program',
	'BlockStatement',
	'ForStatement',
	'ForInStatement',
	'ForOfStatement',
	'CatchClause',
	'SwitchCase',
	'StaticBlock'
]);
const is_function_node = (n: Node | undefined): boolean => !!n && FUNCTION_TYPES.has(n.type);
const is_scope_node = (n: Node | undefined): boolean =>
	!!n && (SCOPE_TYPES.has(n.type) || FUNCTION_TYPES.has(n.type));

function pattern_names(node: unknown, out: Set<string>): void {
	const n = clean(node);
	if (!n) return;
	if (n.type === 'Identifier') {
		const name = (n as { name?: string }).name;
		if (name) out.add(name);
		return;
	}
	if (n.type === 'AssignmentPattern') return pattern_names(n.left, out);
	if (n.type === 'RestElement') return pattern_names(n.argument, out);
	if (n.type === 'TSParameterProperty') return pattern_names(n.parameter, out);
	if (n.type === 'ObjectPattern') {
		for (const prop of (n.properties as Node[]) ?? [])
			pattern_names(prop.type === 'Property' ? prop.value : prop, out);
		return;
	}
	if (n.type === 'ArrayPattern')
		for (const el of (n.elements as Node[]) ?? []) pattern_names(el, out);
}

function pattern_nodes(node: unknown, out: Node[]): void {
	const n = clean(node);
	if (!n) return;
	if (n.type === 'Identifier') {
		out.push(n);
		return;
	}
	if (n.type === 'AssignmentPattern') return pattern_nodes(n.left, out);
	if (n.type === 'RestElement') return pattern_nodes(n.argument, out);
	if (n.type === 'TSParameterProperty') return pattern_nodes(n.parameter, out);
	if (n.type === 'ObjectPattern') {
		for (const prop of (n.properties as Node[]) ?? [])
			pattern_nodes(prop.type === 'Property' ? prop.value : prop, out);
		return;
	}
	if (n.type === 'ArrayPattern')
		for (const el of (n.elements as Node[]) ?? []) pattern_nodes(el, out);
}

export const render_context = {
	meta: {
		type: 'problem',
		docs: {
			description:
				'Every svelte/server render() in core passes its context from server/kit-context.ts.'
		}
	},
	create(context: Context) {
		const file = (context.filename ?? context.getFilename?.() ?? '').replaceAll('\\', '/');
		if (!CORE_SOURCE.test(file)) return {};
		const bindings = new Map<string, Binding>();
		const kit_producers = new Set<string>();
		const render_names = new Set<string>();
		const render_namespaces = new Set<string>();
		const local_functions = new Map<string, Node>();
		const declarations: Decl[] = [];
		const decls_by_scope = new Map<Node, Map<string, Decl>>();
		const params_by_function = new Map<Node, Set<string>>();
		const reassignment_targets: Node[] = [];
		const calls: Node[] = [];
		let program_node: Node | null = null;

		function enclosing_scope(node: Node): Node | null {
			let scope = node.parent as Node | undefined;
			while (scope) {
				if (is_scope_node(scope)) return scope;
				scope = scope.parent as Node | undefined;
			}
			return program_node;
		}

		function register_decl(name: string, value: Node | null, node: Node): void {
			const scope = enclosing_scope(node) ?? program_node;
			if (!scope) return;
			const decl: Decl = { name, value, scope, reassigned: false, derived: false };
			declarations.push(decl);
			let map = decls_by_scope.get(scope);
			if (!map) {
				map = new Map();
				decls_by_scope.set(scope, map);
			}
			map.set(name, decl);
		}

		function register_params(fn: Node, params: unknown): void {
			const names = new Set<string>();
			for (const param of (params as Node[]) ?? []) pattern_names(param, names);
			if (names.size > 0) params_by_function.set(fn, names);
		}

		function resolve_decl(id_node: Node): Decl | null {
			const name = (id_node as { name?: string }).name;
			if (!name) return null;
			let scope = id_node.parent as Node | undefined;
			while (scope) {
				if (is_function_node(scope)) {
					const params = params_by_function.get(scope);
					if (params?.has(name)) return null;
				}
				if (is_scope_node(scope)) {
					const map = decls_by_scope.get(scope);
					const decl = map?.get(name);
					if (decl) return decl;
				}
				scope = scope.parent as Node | undefined;
			}
			return null;
		}

		function function_returns_kit(
			fn: Node,
			args: Node[] | undefined,
			seen: ReadonlySet<string>
		): boolean {
			const returns = return_arguments(fn);
			if (returns.length === 0) return false;
			const param_index = new Map<string, number>();
			((fn.params as Node[]) ?? []).forEach((param, index) => {
				const names = new Set<string>();
				pattern_names(param, names);
				for (const name of names) if (!param_index.has(name)) param_index.set(name, index);
			});
			return returns.every((returned) => {
				const expr = clean(returned);
				if (expr?.type === 'Identifier') {
					const name = (expr as { name?: string }).name;
					const index = name !== undefined ? param_index.get(name) : undefined;
					if (index !== undefined)
						return args?.[index] !== undefined && is_kit_value(args[index], seen);
				}
				return is_kit_value(returned, seen);
			});
		}

		function is_kit_value(node: unknown, seen: ReadonlySet<string>): boolean {
			const n = clean(node);
			if (!n) return false;
			if (n.type === 'Identifier') {
				const decl = resolve_decl(n);
				return decl !== null && decl.derived && !decl.reassigned;
			}
			if (n.type === 'CallExpression') {
				const callee = clean(n.callee);
				const args = n.arguments as Node[] | undefined;
				if (callee?.type === 'Identifier') {
					const name = (callee as { name?: string }).name;
					if (name && kit_producers.has(name)) return true;
					if (name) {
						const fn = local_functions.get(name);
						if (fn && !seen.has(`local:${name}`)) {
							const inner = new Set(seen);
							inner.add(`local:${name}`);
							return function_returns_kit(fn, args, inner);
						}
						const binding = bindings.get(name);
						if (binding && !seen.has(`import:${name}`)) {
							const inner = new Set(seen);
							inner.add(`import:${name}`);
							if (helper_uses_kit(file, binding.source, binding.imported)) return true;
						}
					}
				}
				return is_kit_value_arguments(args, seen);
			}
			if (n.type === 'ConditionalExpression')
				return is_kit_value(n.consequent, seen) && is_kit_value(n.alternate, seen);
			if (n.type === 'LogicalExpression')
				return is_kit_value(n.left, seen) && is_kit_value(n.right, seen);
			if (n.type === 'SequenceExpression') {
				const exprs = n.expressions as Node[] | undefined;
				return (
					Array.isArray(exprs) && exprs.length > 0 && is_kit_value(exprs[exprs.length - 1], seen)
				);
			}
			if (n.type === 'AssignmentExpression') return is_kit_value(n.right, seen);
			if (n.type === 'AwaitExpression') return is_kit_value(n.argument, seen);
			return false;
		}

		function is_kit_value_arguments(args: Node[] | undefined, seen: ReadonlySet<string>): boolean {
			if (!Array.isArray(args)) return false;
			return args.some((arg) => is_kit_value(arg, seen));
		}

		function recompute_derived(): void {
			let changed = true;
			while (changed) {
				changed = false;
				for (const decl of declarations) {
					if (decl.derived || decl.reassigned || !decl.value) continue;
					if (is_kit_value(decl.value, new Set())) {
						decl.derived = true;
						changed = true;
					}
				}
			}
		}

		function is_render_value(node: unknown): boolean {
			const n = clean(node);
			if (!n) return false;
			if (n.type === 'Identifier') return render_names.has((n as { name?: string }).name ?? '');
			if (n.type === 'MemberExpression') {
				if (property_name(n) !== 'render') return false;
				const object = clean(n.object);
				if (object?.type === 'Identifier')
					return render_namespaces.has((object as { name?: string }).name ?? '');
				return is_svelte_server_import(object);
			}
			return false;
		}

		function is_render_callee(call: Node): boolean {
			const callee = clean(call.callee);
			if (!callee) return false;
			if (callee.type === 'Identifier')
				return render_names.has((callee as { name?: string }).name ?? '');
			if (callee.type === 'MemberExpression') {
				if (property_name(callee) !== 'render') return false;
				const object = clean(callee.object);
				if (object?.type === 'Identifier')
					return render_namespaces.has((object as { name?: string }).name ?? '');
				return is_svelte_server_import(object);
			}
			return false;
		}

		function passes_kit_context(call: Node): boolean {
			const args = call.arguments as Node[] | undefined;
			const options = args?.[1] ? clean(args[1]) : null;
			if (options?.type !== 'ObjectExpression') return false;
			let found = false;
			let last: Node | undefined;
			for (const prop of (options.properties as Node[]) ?? []) {
				if (prop.type !== 'Property' || static_key(prop) !== 'context') continue;
				found = true;
				last = prop.value as Node;
			}
			return found && last !== undefined && is_kit_value(last, new Set());
		}

		return {
			Program(node: Node) {
				program_node = node;
				for (const stmt of (node.body as Node[]) ?? []) {
					if (stmt.type !== 'ImportDeclaration') continue;
					const source = name_of(stmt.source);
					if (!source) continue;
					const server = source === SVELTE_SERVER;
					const kit = KIT_CONTEXT_MODULE.test(source);
					for (const spec of (stmt.specifiers as Node[]) ?? []) {
						if (spec.type === 'ImportSpecifier') {
							const imported = name_of(spec.imported);
							const local = name_of(spec.local);
							if (!imported || !local) continue;
							bindings.set(local, { source, imported });
							if (server && imported === 'render') render_names.add(local);
							if (kit && KIT_PRODUCERS.has(imported)) kit_producers.add(local);
						} else if (spec.type === 'ImportNamespaceSpecifier') {
							const local = name_of(spec.local);
							if (local && server) render_namespaces.add(local);
						}
					}
				}
			},
			FunctionDeclaration(node: Node) {
				const name = (node.id as { name?: string } | undefined)?.name;
				if (name) local_functions.set(name, node);
				register_params(node, node.params);
			},
			FunctionExpression(node: Node) {
				register_params(node, node.params);
			},
			ArrowFunctionExpression(node: Node) {
				register_params(node, node.params);
			},
			VariableDeclarator(node: Node) {
				const id = node.id as Node | undefined;
				const init = node.init as Node | null | undefined;
				if (!id) return;
				if (id.type === 'Identifier') {
					const name = (id as { name?: string }).name;
					if (!name) return;
					if (is_svelte_server_import(init)) render_namespaces.add(name);
					else if (init) {
						const member = unwrap_import(init);
						if (
							member?.type === 'MemberExpression' &&
							property_name(member) === 'render' &&
							is_svelte_server_import(member.object)
						)
							render_names.add(name);
					}
					if (init && is_render_value(init)) render_names.add(name);
					register_decl(name, init ?? null, node);
					const fn = init ? clean(init) : null;
					if (fn && (fn.type === 'ArrowFunctionExpression' || fn.type === 'FunctionExpression'))
						local_functions.set(name, init as Node);
				} else if (id.type === 'ObjectPattern' && is_svelte_server_import(init)) {
					for (const prop of (id.properties as Node[]) ?? []) {
						if (prop.type !== 'Property' || static_key(prop) !== 'render') continue;
						const local = name_of(prop.value);
						if (local) render_names.add(local);
					}
				}
			},
			AssignmentExpression(node: Node) {
				const left = node.left as Node | undefined;
				if (left?.type === 'Identifier') reassignment_targets.push(left);
			},
			UpdateExpression(node: Node) {
				const argument = node.argument as Node | undefined;
				if (argument?.type === 'Identifier') reassignment_targets.push(argument);
			},
			CallExpression(node: Node) {
				calls.push(node);
			},
			'Program:exit'() {
				for (const target of reassignment_targets) {
					const ids: Node[] = [];
					pattern_nodes(target, ids);
					for (const id of ids) {
						const decl = resolve_decl(id);
						if (decl) decl.reassigned = true;
					}
				}
				recompute_derived();
				for (const call of calls) {
					if (!is_render_callee(call)) continue;
					if (!passes_kit_context(call))
						context.report({ node: call, message: MESSAGE_RENDER_CONTEXT });
				}
			}
		};
	}
};
