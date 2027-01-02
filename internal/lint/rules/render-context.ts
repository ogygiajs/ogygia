// ── ogygia/render-context ─────────────────────────────────────────────────
// Every `svelte/server` `render()` in packages/core/src passes a `context` from
// server/kit-context.ts: otherwise federated and held regions lose the page store (#2976).

import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { parseSync } from 'rolldown/utils';
import { moduleScopes } from '../../compilerkit/src/scopes.ts';
import type { Context, Node } from './shared.ts';

type Scope = ReturnType<typeof moduleScopes>['scope'];
type Ast = { type: string; [key: string]: unknown };

const CORE_SOURCE = /(^|\/)packages\/core\/src\//;
const SVELTE_SERVER = 'svelte/server';
const KIT_CONTEXT_MODULE = /(^|\/)kit-context(\.[cm]?[jt]s)?$/;
const KIT_PRODUCERS = new Set(['kit_render_context', 'held_root_context']);
const WRAPPERS = new Set([
	'ParenthesizedExpression',
	'TSAsExpression',
	'TSSatisfiesExpression',
	'TSNonNullExpression',
	'TSTypeAssertion',
	'TSInstantiationExpression'
]);
const MESSAGE_RENDER_CONTEXT =
	'Every `svelte/server` `render()` in packages/core/src passes a `context` from server/kit-context.ts (`kit_render_context()` or `held_root_context()`, directly or through a helper): otherwise federated and held regions lose the page store (#2976).';

type ImportInfo = { source: string; imported: string };
type DeclEntry = { key: string; init: Ast };
type Module = {
	file: string;
	program: Ast;
	root: Scope;
	scopes: WeakMap<Ast, Scope>;
	at: WeakMap<Ast, Scope>;
	imports: Map<string, ImportInfo>;
	kitProducers: Set<string>;
	renderAliases: Set<string>;
	renderNamespaces: Set<string>;
	renderDestructures: DeclEntry[];
	functions: Map<string, Ast>;
	declarations: DeclEntry[];
	reassigned: Set<string>;
	derived: Set<string>;
	calls: Ast[];
};
type Target =
	| { kind: 'producer' }
	| { kind: 'function'; module: Module; node: Ast }
	| { kind: 'value'; module: Module; node: Ast };

const scope_ids = new WeakMap<Scope, number>();
let next_scope_id = 1;
const module_cache = new Map<string, Module | null>();
const module_loading = new Set<string>();

const is_node = (value: unknown): value is Ast =>
	!!value && typeof value === 'object' && typeof (value as { type?: unknown }).type === 'string';

function clean(node: unknown): Ast | null {
	let n = node as Ast | null | undefined;
	while (is_node(n)) {
		if (WRAPPERS.has(n.type)) {
			n = n.expression as Ast | undefined;
			continue;
		}
		return n;
	}
	return null;
}

function unwrap_import(node: unknown): Ast | null {
	let n = clean(node);
	while (n?.type === 'AwaitExpression') n = clean(n.argument);
	return n;
}

function ident_name(node: unknown): string | undefined {
	const n = clean(node);
	return n?.type === 'Identifier' && typeof n.name === 'string' ? n.name : undefined;
}

function static_string(node: unknown): string | undefined {
	const n = clean(node);
	if (!n) return undefined;
	if (n.type === 'Literal' && typeof n.value === 'string') return n.value;
	if (n.type === 'TemplateLiteral') {
		const expressions = n.expressions as unknown[] | undefined;
		if (expressions && expressions.length > 0) return undefined;
		const quasis = n.quasis as Ast[] | undefined;
		const value = quasis?.[0]?.value as { cooked?: string; raw?: string } | undefined;
		return value?.cooked ?? value?.raw;
	}
	return undefined;
}

function is_svelte_server_import(node: unknown): boolean {
	const n = unwrap_import(node);
	return n?.type === 'ImportExpression' && static_string(n.source) === SVELTE_SERVER;
}

function is_kit_context_source(source: string): boolean {
	return KIT_CONTEXT_MODULE.test(source);
}

function member_property(node: Ast): string | undefined {
	if (node.type !== 'MemberExpression') return undefined;
	if (!node.computed) return ident_name(node.property);
	return static_string(node.property);
}

function static_property_key(node: Ast): string | undefined {
	if (node.computed) return undefined;
	const key = clean(node.key);
	if (key?.type === 'Identifier' && typeof key.name === 'string') return key.name;
	if (key?.type === 'Literal' && typeof key.value === 'string') return key.value;
	return undefined;
}

function pattern_identifiers(node: unknown, out: Ast[] = []): Ast[] {
	const n = clean(node);
	if (!n) return out;
	if (n.type === 'Identifier') {
		out.push(n);
		return out;
	}
	if (n.type === 'AssignmentPattern') return pattern_identifiers(n.left, out);
	if (n.type === 'RestElement' || n.type === 'SpreadElement')
		return pattern_identifiers(n.argument, out);
	if (n.type === 'TSParameterProperty') return pattern_identifiers(n.parameter, out);
	if (n.type === 'ObjectPattern' || n.type === 'ObjectExpression') {
		for (const prop of (n.properties as Ast[] | undefined) ?? []) {
			if (!is_node(prop)) continue;
			if (prop.type === 'Property') pattern_identifiers(prop.value, out);
			else if (prop.type === 'RestElement' || prop.type === 'SpreadElement')
				pattern_identifiers(prop.argument, out);
		}
		return out;
	}
	if (n.type === 'ArrayPattern' || n.type === 'ArrayExpression') {
		for (const element of (n.elements as unknown[] | undefined) ?? [])
			if (element) pattern_identifiers(element, out);
	}
	return out;
}

function ast_children(node: Ast): Ast[] {
	const out: Ast[] = [];
	for (const [key, value] of Object.entries(node)) {
		if (
			key === 'type' ||
			key === 'start' ||
			key === 'end' ||
			key === 'loc' ||
			key === 'range' ||
			key === 'raw'
		)
			continue;
		if (Array.isArray(value)) {
			for (const item of value) if (is_node(item)) out.push(item);
		} else if (is_node(value)) out.push(value);
	}
	return out;
}

function program_statements(program: Ast): Ast[] {
	return (program.body as Ast[] | undefined) ?? [];
}

function binding_key(scope: Scope, name: string): string | null {
	const owner = scope.find_owner(name);
	if (!owner) return null;
	let id = scope_ids.get(owner);
	if (id === undefined) {
		id = next_scope_id++;
		scope_ids.set(owner, id);
	}
	return `${id}:${name}`;
}

function binding_key_at(module: Module, node: Ast): string | null {
	const name = ident_name(node);
	if (!name) return null;
	const scope = module.at.get(node);
	if (!scope) return null;
	return binding_key(scope, name);
}

function fn_key(module: Module, node: Ast): string {
	return `fn:${module.file}@${String(node.start)}:${String(node.end)}`;
}

function resolve_relative(from_file: string, source: string): string | null {
	if (!source.startsWith('.')) return null;
	const base = path.resolve(path.dirname(from_file), source);
	for (const suffix of ['', '.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.cjs']) {
		const candidate = `${base}${suffix}`;
		try {
			if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
		} catch {
			// (unreadable candidate; try the next)
		}
	}
	for (const suffix of ['index.ts', 'index.tsx', 'index.mts', 'index.cts', 'index.js']) {
		const candidate = path.join(base, suffix);
		try {
			if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
		} catch {
			// (unreadable candidate; try the next)
		}
	}
	return null;
}

function parse_program(file: string, text: string): Ast | null {
	const name = file.endsWith('.svelte') ? `${file}.ts` : file;
	const lang = file.endsWith('.svelte') || /\.(ts|tsx|mts|cts)$/.test(file) ? 'ts' : 'js';
	const result = parseSync(name, text, { lang });
	if (result.errors && result.errors.length > 0) return null;
	const program = result.program as unknown as Ast | undefined;
	return is_node(program) ? program : null;
}

/** Whether `statement` never completes normally (every path returns or throws). */
function terminates(statement: Ast | null): boolean {
	if (!statement) return false;
	if (statement.type === 'ReturnStatement' || statement.type === 'ThrowStatement') return true;
	if (statement.type === 'BlockStatement') {
		for (const child of (statement.body as Ast[] | undefined) ?? []) {
			if (terminates(child)) return true;
		}
		return false;
	}
	if (statement.type === 'IfStatement')
		return (
			is_node(statement.alternate) &&
			terminates(clean(statement.consequent)) &&
			terminates(clean(statement.alternate))
		);
	if (statement.type === 'LabeledStatement') return terminates(clean(statement.body));
	if (statement.type === 'TryStatement') {
		const finalizer = is_node(statement.finalizer) ? statement.finalizer : null;
		if (finalizer && terminates(finalizer)) return true;
		const block = is_node(statement.block) ? statement.block : null;
		const handler = is_node(statement.handler) ? statement.handler : null;
		if (!block || !terminates(block)) return false;
		if (handler && is_node(handler.body) && !terminates(handler.body)) return false;
		return true;
	}
	return false;
}

/** Every explicit return expression (null for a bare `return;`) and whether the body cannot fall through. */
function return_expressions(fn: Ast): { complete: boolean; entries: Array<Ast | null> } {
	const raw_body = is_node(fn.body) ? fn.body : null;
	const body = raw_body ? (clean(raw_body) ?? raw_body) : null;
	if (!body) return { complete: false, entries: [] };
	if (body.type !== 'BlockStatement') return { complete: true, entries: [body] };
	const entries: Array<Ast | null> = [];
	const visit = (node: unknown): void => {
		if (!is_node(node)) return;
		if (
			node.type === 'FunctionDeclaration' ||
			node.type === 'FunctionExpression' ||
			node.type === 'ArrowFunctionExpression'
		)
			return;
		if (node.type === 'ReturnStatement') entries.push(clean(node.argument));
		for (const child of ast_children(node)) visit(child);
	};
	visit(body);
	return { complete: terminates(body), entries };
}

function mark_reassigned(module: Module, target: unknown, scope: Scope): void {
	for (const identifier of pattern_identifiers(target)) {
		const name = ident_name(identifier);
		if (!name) continue;
		const key = binding_key(scope, name);
		if (key) module.reassigned.add(key);
	}
}

function is_namespace_value(module: Module, node: unknown): boolean {
	const n = clean(node);
	if (!n) return false;
	if (n.type === 'Identifier') {
		const key = binding_key_at(module, n);
		return key !== null && module.renderNamespaces.has(key);
	}
	return is_svelte_server_import(n);
}

function is_render_value(module: Module, node: unknown): boolean {
	const n = clean(node);
	if (!n) return false;
	if (n.type === 'Identifier') {
		const key = binding_key_at(module, n);
		return key !== null && module.renderAliases.has(key);
	}
	if (n.type === 'MemberExpression') {
		if (member_property(n) !== 'render') return false;
		const object = clean(n.object);
		if (object?.type === 'Identifier') {
			const key = binding_key_at(module, object);
			return key !== null && module.renderNamespaces.has(key);
		}
		return is_svelte_server_import(object);
	}
	return false;
}

function is_render_call(module: Module, call: Ast): boolean {
	const callee = clean(call.callee);
	if (!callee) return false;
	if (callee.type === 'Identifier') {
		const key = binding_key_at(module, callee);
		return key !== null && module.renderAliases.has(key);
	}
	if (callee.type === 'MemberExpression') {
		if (member_property(callee) !== 'render') return false;
		const object = clean(callee.object);
		if (object?.type === 'Identifier') {
			const key = binding_key_at(module, object);
			return key !== null && module.renderNamespaces.has(key);
		}
		return is_svelte_server_import(object);
	}
	return false;
}

function is_kit_value_arguments(
	module: Module,
	args: Ast[] | undefined,
	seen: ReadonlySet<string>
): boolean {
	if (!args) return false;
	for (const arg of args) if (is_kit_value(module, arg, seen)) return true;
	return false;
}

function function_returns_kit(
	module: Module,
	fn: Ast,
	args: Ast[] | undefined,
	seen: ReadonlySet<string>
): boolean {
	const { complete, entries } = return_expressions(fn);
	if (!complete || entries.length === 0) return false;
	const fn_scope = module.at.get(fn);
	const param_indices = new Map<string, number>();
	if (fn_scope) {
		((fn.params as Ast[] | undefined) ?? []).forEach((param, index) => {
			for (const identifier of pattern_identifiers(param)) {
				const name = ident_name(identifier);
				if (!name) continue;
				const key = binding_key(fn_scope, name);
				if (key && !module.reassigned.has(key) && !param_indices.has(key))
					param_indices.set(key, index);
			}
		});
	}
	return entries.every((returned) => {
		if (!returned) return false;
		const expr = clean(returned);
		if (expr?.type === 'Identifier') {
			const key = binding_key_at(module, expr);
			const index = key ? param_indices.get(key) : undefined;
			if (index !== undefined) {
				const arg = args?.[index];
				return arg !== undefined && is_kit_value(module, arg, seen);
			}
		}
		return is_kit_value(module, returned, seen);
	});
}

function is_kit_value(module: Module, node: unknown, seen: ReadonlySet<string>): boolean {
	const n = clean(node);
	if (!n) return false;
	if (n.type === 'Identifier') {
		const key = binding_key_at(module, n);
		return key !== null && module.derived.has(key) && !module.reassigned.has(key);
	}
	if (n.type === 'CallExpression') {
		const callee = clean(n.callee);
		const args = n.arguments as Ast[] | undefined;
		if (callee?.type === 'Identifier') {
			const key = binding_key_at(module, callee);
			if (key !== null) {
				if (module.kitProducers.has(key)) return true;
				const fn = module.functions.get(key);
				if (fn) {
					if (module.reassigned.has(key)) return false;
					const key_fn = fn_key(module, fn);
					if (seen.has(key_fn)) return false;
					const inner = new Set(seen);
					inner.add(key_fn);
					return function_returns_kit(module, fn, args, inner);
				}
				if (module.imports.has(key)) {
					if (verify_import_binding(module, key, seen)) return true;
					return is_kit_value_arguments(module, args, seen);
				}
			}
		}
		return is_kit_value_arguments(module, args, seen);
	}
	if (n.type === 'ConditionalExpression')
		return is_kit_value(module, n.consequent, seen) && is_kit_value(module, n.alternate, seen);
	if (n.type === 'LogicalExpression')
		return is_kit_value(module, n.left, seen) && is_kit_value(module, n.right, seen);
	if (n.type === 'SequenceExpression') {
		const exprs = n.expressions as Ast[] | undefined;
		return !!exprs && exprs.length > 0 && is_kit_value(module, exprs[exprs.length - 1], seen);
	}
	if (n.type === 'AssignmentExpression') {
		if (n.operator !== '=') return false;
		return is_kit_value(module, n.right, seen);
	}
	if (n.type === 'AwaitExpression') return is_kit_value(module, n.argument, seen);
	return false;
}

function root_value_target(
	module: Module,
	local_name: string,
	seen: ReadonlySet<string>
): Target | null {
	const key = binding_key(module.root, local_name);
	if (!key || module.reassigned.has(key)) return null;
	const imported = module.imports.get(key);
	if (imported) return resolve_import_target(module, imported, seen);
	const fn = module.functions.get(key);
	if (fn) return { kind: 'function', module, node: fn };
	const declarations = module.declarations.filter((entry) => entry.key === key);
	if (declarations.length === 1) return { kind: 'value', module, node: declarations[0]!.init };
	return null;
}

function resolve_import_target(
	module: Module,
	info: ImportInfo,
	seen: ReadonlySet<string>
): Target | null {
	if (is_kit_context_source(info.source)) {
		return KIT_PRODUCERS.has(info.imported) ? { kind: 'producer' } : null;
	}
	const file = resolve_relative(module.file, info.source);
	if (!file) return null;
	const other = load_module(file);
	if (!other) return null;
	return find_export(other, info.imported, seen);
}

function find_export(module: Module, name: string, seen: ReadonlySet<string>): Target | null {
	const key = `export:${module.file}#${name}`;
	if (seen.has(key)) return null;
	const inner = new Set(seen);
	inner.add(key);
	for (const statement of program_statements(module.program)) {
		if (statement.type === 'ExportNamedDeclaration') {
			const declaration = is_node(statement.declaration) ? statement.declaration : null;
			if (declaration?.type === 'FunctionDeclaration') {
				if (ident_name(declaration.id) === name)
					return { kind: 'function', module, node: declaration };
			} else if (declaration?.type === 'VariableDeclaration') {
				for (const declarator of (declaration.declarations as Ast[] | undefined) ?? []) {
					const id = clean(declarator.id);
					if (id?.type === 'Identifier' && ident_name(id) === name)
						return root_value_target(module, name, inner);
				}
			}
			const source = static_string(statement.source);
			for (const spec of (statement.specifiers as Ast[] | undefined) ?? []) {
				if (spec.type !== 'ExportSpecifier') continue;
				const exported = ident_name(spec.exported) ?? static_string(spec.exported);
				if (exported !== name) continue;
				const local_name = ident_name(spec.local) ?? static_string(spec.local);
				if (!local_name) continue;
				if (source) return resolve_import_target(module, { source, imported: local_name }, inner);
				return root_value_target(module, local_name, inner);
			}
		} else if (statement.type === 'ExportAllDeclaration') {
			const source = static_string(statement.source);
			if (!source || statement.exported) continue;
			const target = resolve_import_target(module, { source, imported: name }, inner);
			if (target) return target;
		}
	}
	return null;
}

function verify_import_binding(module: Module, key: string, seen: ReadonlySet<string>): boolean {
	const info = module.imports.get(key);
	if (!info) return false;
	const target = resolve_import_target(module, info, seen);
	if (!target) return false;
	if (target.kind === 'producer') return true;
	if (target.kind === 'function') {
		const key_fn = fn_key(target.module, target.node);
		if (seen.has(key_fn)) return false;
		const inner = new Set(seen);
		inner.add(key_fn);
		return function_returns_kit(target.module, target.node, undefined, inner);
	}
	return is_kit_value(target.module, target.node, seen);
}

function passes_kit_context(module: Module, call: Ast): boolean {
	const args = call.arguments as Ast[] | undefined;
	const options = args?.[1] ? clean(args[1]) : null;
	if (options?.type !== 'ObjectExpression') return false;
	let found = false;
	let last: Ast | null = null;
	for (const prop of (options.properties as Ast[] | undefined) ?? []) {
		if (!is_node(prop)) return false;
		if (prop.type !== 'Property') return false;
		const key = static_property_key(prop);
		if (key === undefined) return false;
		if (key === 'context') {
			found = true;
			last = clean(prop.value) ?? (is_node(prop.value) ? prop.value : null);
		}
	}
	return found && last !== null && is_kit_value(module, last, new Set());
}

function analyze_module(file: string, text: string): Module | null {
	const program = parse_program(file, text);
	if (!program) return null;
	const scoped = moduleScopes(program as never);
	const scopes = scoped.map as unknown as WeakMap<Ast, Scope>;
	const root = scoped.scope as unknown as Scope;
	for (const statement of program_statements(program)) {
		if (statement.type !== 'ImportDeclaration') continue;
		for (const spec of (statement.specifiers as Ast[] | undefined) ?? []) {
			if (spec.type !== 'ImportNamespaceSpecifier') continue;
			const local = ident_name(spec.local);
			if (local) (root.declarations as Map<string, unknown>).set(local, spec);
		}
	}
	const module: Module = {
		file,
		program,
		root,
		scopes,
		at: new WeakMap(),
		imports: new Map(),
		kitProducers: new Set(),
		renderAliases: new Set(),
		renderNamespaces: new Set(),
		renderDestructures: [],
		functions: new Map(),
		declarations: [],
		reassigned: new Set(),
		derived: new Set(),
		calls: []
	};
	for (const statement of program_statements(program)) {
		if (statement.type !== 'ImportDeclaration') continue;
		const source = static_string(statement.source);
		if (!source) continue;
		for (const spec of (statement.specifiers as Ast[] | undefined) ?? []) {
			const local = ident_name(spec.local);
			if (!local) continue;
			const key = binding_key(root, local);
			if (!key) continue;
			if (spec.type === 'ImportSpecifier') {
				const imported = ident_name(spec.imported) ?? static_string(spec.imported);
				if (!imported) continue;
				module.imports.set(key, { source, imported });
				if (source === SVELTE_SERVER && imported === 'render') module.renderAliases.add(key);
				if (is_kit_context_source(source) && KIT_PRODUCERS.has(imported))
					module.kitProducers.add(key);
			} else if (spec.type === 'ImportNamespaceSpecifier' && source === SVELTE_SERVER) {
				module.renderNamespaces.add(key);
			}
		}
	}
	const visit = (node: Ast, outer: Scope): void => {
		const inner = scopes.get(node) ?? outer;
		module.at.set(node, inner);
		if (node.type === 'FunctionDeclaration') {
			const name = ident_name(node.id);
			if (name) {
				const key = binding_key(outer, name);
				if (key) module.functions.set(key, node);
			}
		} else if (node.type === 'VariableDeclarator') {
			const id = clean(node.id);
			const init = is_node(node.init) ? node.init : null;
			if (id?.type === 'Identifier') {
				const name = ident_name(id);
				if (name) {
					const key = binding_key(inner, name);
					if (key) {
						if (init && is_svelte_server_import(init)) module.renderNamespaces.add(key);
						else if (init && is_render_member_import(init)) module.renderAliases.add(key);
						if (init) module.declarations.push({ key, init });
						if (init) {
							const fn_init = clean(init);
							if (
								fn_init &&
								(fn_init.type === 'ArrowFunctionExpression' ||
									fn_init.type === 'FunctionExpression')
							)
								module.functions.set(key, fn_init);
						}
					}
				}
			} else if (id?.type === 'ObjectPattern' && init) {
				for (const prop of (id.properties as Ast[] | undefined) ?? []) {
					if (!is_node(prop) || prop.type !== 'Property') continue;
					if (static_property_key(prop) !== 'render') continue;
					for (const identifier of pattern_identifiers(prop.value)) {
						const name = ident_name(identifier);
						if (!name) continue;
						const key = binding_key(inner, name);
						if (key) module.renderDestructures.push({ key, init });
					}
				}
			}
		} else if (node.type === 'AssignmentExpression') {
			mark_reassigned(module, node.left, inner);
		} else if (node.type === 'UpdateExpression') {
			mark_reassigned(module, node.argument, inner);
		} else if (node.type === 'ForInStatement' || node.type === 'ForOfStatement') {
			const left = clean(node.left);
			if (left && left.type !== 'VariableDeclaration') mark_reassigned(module, left, inner);
		} else if (node.type === 'CallExpression') {
			module.calls.push(node);
		}
		for (const child of ast_children(node)) visit(child, inner);
	};
	visit(program, root);
	let changed = true;
	while (changed) {
		changed = false;
		for (const declaration of module.declarations) {
			if (
				!module.renderNamespaces.has(declaration.key) &&
				is_namespace_value(module, declaration.init)
			) {
				module.renderNamespaces.add(declaration.key);
				changed = true;
			}
			if (!module.renderAliases.has(declaration.key) && is_render_value(module, declaration.init)) {
				module.renderAliases.add(declaration.key);
				changed = true;
			}
		}
		for (const destructure of module.renderDestructures) {
			if (
				!module.renderAliases.has(destructure.key) &&
				is_namespace_value(module, destructure.init)
			) {
				module.renderAliases.add(destructure.key);
				changed = true;
			}
		}
	}
	const declaration_counts = new Map<string, number>();
	for (const declaration of module.declarations)
		declaration_counts.set(declaration.key, (declaration_counts.get(declaration.key) ?? 0) + 1);
	changed = true;
	while (changed) {
		changed = false;
		for (const declaration of module.declarations) {
			if (
				(declaration_counts.get(declaration.key) ?? 0) !== 1 ||
				module.derived.has(declaration.key) ||
				module.reassigned.has(declaration.key)
			)
				continue;
			if (is_kit_value(module, declaration.init, new Set())) {
				module.derived.add(declaration.key);
				changed = true;
			}
		}
	}
	return module;
}

function is_render_member_import(node: unknown): boolean {
	const n = clean(node);
	return (
		n?.type === 'MemberExpression' &&
		member_property(n) === 'render' &&
		is_svelte_server_import(n.object)
	);
}

function load_module(file: string): Module | null {
	if (module_cache.has(file)) return module_cache.get(file) ?? null;
	if (module_loading.has(file)) return null;
	let text: string;
	try {
		text = readFileSync(file, 'utf8');
	} catch {
		module_cache.set(file, null);
		return null;
	}
	module_loading.add(file);
	const module = analyze_module(file, text);
	module_loading.delete(file);
	module_cache.set(file, module);
	return module;
}

/**
 * `ogygia/render-context` (#2976): every `svelte/server` `render()` in packages/core/src passes a
 * `context` from server/kit-context.ts: `kit_render_context()` or `held_root_context()`, directly,
 * through scoped local bindings and branches, a local wrapper or a verified cross-file helper.
 *
 * Limits: an unresolved or imported wrapper called with a kit-context argument
 * (`nested_context(base)`) is trusted to preserve it; spread, non-object or duplicate-property
 * options and compound assignments fail closed; a helper whose complete return path cannot be
 * proven (for example through a loop or `switch`) fails closed; `Map.clear()` and passing `render`
 * higher-order are out of scope.
 */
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
		const source = context as { sourceCode?: { text?: string } };
		const text = source.sourceCode?.text ?? '';
		if (!text) return {};
		const module = analyze_module(file, text);
		if (!module) return {};
		const flagged = new Set<string>();
		for (const call of module.calls) {
			if (!is_render_call(module, call)) continue;
			if (passes_kit_context(module, call)) continue;
			flagged.add(`${String(call.start)}:${String(call.end)}`);
		}
		if (flagged.size === 0) return {};
		return {
			CallExpression(node: Node) {
				const located = node as Node & {
					range?: [number, number];
					start?: number;
					end?: number;
				};
				const start = located.range ? located.range[0] : located.start;
				const end = located.range ? located.range[1] : located.end;
				if (start === undefined || end === undefined) return;
				if (flagged.has(`${start}:${end}`))
					context.report({ node, message: MESSAGE_RENDER_CONTEXT });
			}
		};
	}
};
