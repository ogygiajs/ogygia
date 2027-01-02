// ── ogygia/readonly-tables ────────────────────────────────────────────────
// A module-scope `const` table (`new Set(…)`, `new Map(…)` or an array literal) that this module
// never mutates is declared readonly (`ReadonlySet`, `ReadonlyMap` or `readonly T[]`), so every
// importer is told by its type that the table never grows (#2599).

import { ALL_SOURCE, type Context, type Node } from './shared.ts';

const MUTATORS: ReadonlySet<string> = new Set([
	'add',
	'set',
	'delete',
	'clear',
	'push',
	'pop',
	'shift',
	'unshift',
	'splice',
	'sort',
	'reverse',
	'fill',
	'copyWithin'
]);

const READONLY_TYPES: ReadonlySet<string> = new Set([
	'ReadonlySet',
	'ReadonlyMap',
	'ReadonlyArray',
	'Readonly'
]);

const WRAPPERS: ReadonlySet<string> = new Set([
	'ParenthesizedExpression',
	'TSAsExpression',
	'TSSatisfiesExpression',
	'TSNonNullExpression',
	'TSTypeAssertion',
	'TSInstantiationExpression'
]);

const SKIPPED_KEYS: ReadonlySet<string> = new Set([
	'parent',
	'loc',
	'range',
	'start',
	'end',
	'type',
	'raw'
]);

/**
 * Pre-#2599 baseline: existing module tables that are never mutated in their module. Frozen so
 * new code is checked; burning these down (making each table readonly or proving it mutates) is a
 * follow-up.
 */
const LEGACY: ReadonlyMap<string, ReadonlySet<string>> = new Map([
	['packages/bake/src/bake.ts', new Set(['INDEX_EXTS', 'RESOLVE_EXTS'])],
	['packages/compiler/src/fouc-css.ts', new Set(['RESOLVE_SUFFIXES'])],
	[
		'packages/compiler/src/kit.ts',
		new Set(['LAYOUT_SERVER', 'LAYOUT_UNIVERSAL', 'PAGE_SERVER', 'PAGE_UNIVERSAL'])
	],
	['packages/compiler/src/link/router-css.ts', new Set(['RESOLVE_SUFFIXES'])],
	['packages/compiler/src/link/runtime-entry.ts', new Set(['FEATURE_ORDER'])],
	['packages/compiler/src/ownership-stamps.ts', new Set(['CHILD_KEYS'])],
	['packages/compiler/src/vite/kit-dirs.ts', new Set(['CONFIG_FILES'])],
	['packages/config/src/tsdown.ts', new Set(['SHARED'])],
	['packages/content/src/vite/index.ts', new Set(['DEFAULT_EXTENSIONS'])],
	['packages/core/src/contract/hydration-hazards.ts', new Set(['BROWSER_READS'])],
	['packages/core/src/contract/markup-text.ts', new Set(['RUNTIME_MARKS'])],
	['packages/core/src/open-elements.ts', new Set(['HEADINGS'])],
	['packages/core/src/server/dead-kit-resolves.ts', new Set(['SCRIPT_BYTES'])],
	['packages/core/src/server/page-stream.ts', new Set(['BODY_CLOSE_BYTES'])],
	['packages/devtools/src/devtools/ledger-dom.ts', new Set(['DOCK_MARKS'])],
	['packages/devtools/src/devtools/styles.ts', new Set(['STATES'])],
	['packages/devtools/src/profiler/crypto.ts', new Set(['MAGIC'])],
	['packages/devtools/src/profiler/index.ts', new Set(['REPORT_IDENTITY', 'SCRIPT_MODULE_EXTS'])],
	['packages/devtools/src/profiler/ledger.ts', new Set(['REGEXP_METHODS'])],
	['packages/devtools/src/profiler/patterns.ts', new Set(['RULES'])],
	['packages/devtools/src/profiler/source-scan.ts', new Set(['WRITE_VERBS'])],
	['packages/devtools/src/profiler/visit.ts', new Set(['RESOURCE_TYPES'])],
	['packages/federation/src/shared-state.ts', new Set(['KEYED_WRITES'])],
	['packages/insights/src/third-party.ts', new Set(['KNOWN'])],
	['packages/machine/src/stage.ts', new Set(['STAGE_COMPILED'])],
	['packages/postrender/src/backends/define.ts', new Set(['CAPS_CONSISTENCY', 'CAPS_TTL'])],
	['packages/postrender/src/tags.ts', new Set(['OPTIONAL_ORDER'])],
	['packages/tooling/src/e2e/run.ts', new Set(['EXCLUSIVE'])]
]);

const MESSAGE = (name: string, hint: string): string =>
	`${name} is a module table this module never mutates: type it readonly (${hint}) so importers see it cannot grow.`;

function children(node: Node): Node[] {
	const out: Node[] = [];
	for (const key of Object.keys(node)) {
		if (SKIPPED_KEYS.has(key)) continue;
		const value = node[key];
		if (Array.isArray(value)) {
			for (const item of value)
				if (item && typeof item === 'object' && typeof (item as Node).type === 'string')
					out.push(item as Node);
		} else if (value && typeof value === 'object' && typeof (value as Node).type === 'string') {
			out.push(value as Node);
		}
	}
	return out;
}

function unwrap(node: Node | null | undefined): Node | null | undefined {
	let current = node;
	while (current && WRAPPERS.has(current.type)) current = current.expression as Node;
	return current;
}

function identifier_name(node: Node | null | undefined): string | undefined {
	const n = unwrap(node);
	return n?.type === 'Identifier' ? (n as { name?: string }).name : undefined;
}

function is_readonly_type(type: Node | null | undefined): boolean {
	if (!type) return false;
	if (type.type === 'TSTypeOperator')
		return (type as { operator?: string }).operator === 'readonly';
	if (type.type === 'TSTypeReference') {
		const name = identifier_name(type.typeName as Node);
		return name !== undefined && READONLY_TYPES.has(name);
	}
	return false;
}

function has_readonly_type(declarator: Node): boolean {
	const id = declarator.id as Node | undefined;
	const annotation = (id as { typeAnnotation?: { typeAnnotation?: Node } } | undefined)
		?.typeAnnotation?.typeAnnotation;
	if (is_readonly_type(annotation)) return true;
	let init = declarator.init as Node | null | undefined;
	while (init && WRAPPERS.has(init.type)) {
		const type = (init as { typeAnnotation?: Node }).typeAnnotation;
		if (is_readonly_type(type)) return true;
		if (type?.type === 'TSTypeReference' && identifier_name(type.typeName as Node) === 'const')
			return true;
		init = init.expression as Node;
	}
	return false;
}

function table_kind(init: Node | null | undefined): 'set' | 'map' | 'array' | null {
	const n = unwrap(init);
	if (!n) return null;
	if (n.type === 'ArrayExpression') return 'array';
	if (n.type !== 'NewExpression') return null;
	const callee = identifier_name(n.callee as Node);
	if (callee === 'Set') return 'set';
	if (callee === 'Map') return 'map';
	return null;
}

function pattern_names(node: Node | null | undefined, into: Set<string>): void {
	if (!node) return;
	switch (node.type) {
		case 'Identifier':
			into.add((node as { name: string }).name);
			return;
		case 'ObjectPattern':
			for (const prop of node.properties as Node[])
				pattern_names((prop.type === 'RestElement' ? prop.argument : prop.value) as Node, into);
			return;
		case 'ArrayPattern':
			for (const element of node.elements as (Node | null)[]) pattern_names(element, into);
			return;
		case 'RestElement':
			pattern_names(node.argument as Node, into);
			return;
		case 'AssignmentPattern':
			pattern_names(node.left as Node, into);
			return;
		case 'TSParameterProperty':
			pattern_names(node.parameter as Node, into);
	}
}

function root_identifier(node: Node | null | undefined): string | undefined {
	const n = unwrap(node);
	if (n?.type === 'Identifier') return (n as { name?: string }).name;
	if (n?.type === 'MemberExpression') return root_identifier(n.object as Node);
	if (n?.type === 'ChainExpression') return root_identifier(n.expression as Node);
	return undefined;
}

type Binding = { kind: 'table' | 'alias' | 'other'; target?: string; scope?: Scope };
type Scope = { parent: Scope | null; bindings: Map<string, Binding> };

function make_scope(parent: Scope | null): Scope {
	return { parent, bindings: new Map() };
}

function declare(scope: Scope, name: string, binding: Binding): void {
	if (!scope.bindings.has(name)) scope.bindings.set(name, binding);
}

function alias_binding(scope: Scope, init: Node | null | undefined): Binding {
	const target = identifier_name(init as Node | null);
	if (target !== undefined) return { kind: 'alias', target, scope };
	return { kind: 'other' };
}

function collect_declaration_bindings(
	scope: Scope,
	declaration: Node,
	module_scope: boolean,
	tracked: ReadonlySet<string>
): void {
	const kind = declaration.kind as string;
	for (const declarator of declaration.declarations as Node[]) {
		const id = declarator.id as Node;
		const names = new Set<string>();
		pattern_names(id, names);
		for (const name of names) {
			if (module_scope && tracked.has(name)) {
				declare(scope, name, { kind: 'table', target: name });
			} else if (kind === 'const' && id.type === 'Identifier' && declarator.init !== undefined) {
				declare(scope, name, alias_binding(scope, declarator.init as Node));
			} else {
				declare(scope, name, { kind: 'other' });
			}
		}
	}
}

function collect_import_bindings(scope: Scope, declaration: Node): void {
	for (const specifier of (declaration.specifiers as Node[] | undefined) ?? []) {
		const local = (specifier as { local?: Node }).local;
		const name = identifier_name(local);
		if (name !== undefined) declare(scope, name, { kind: 'other' });
	}
}

function collect_top_level_bindings(
	scope: Scope,
	body: readonly Node[],
	tracked: ReadonlySet<string>,
	module_scope: boolean
): void {
	for (const statement of body) {
		const declaration =
			statement.type === 'ExportNamedDeclaration'
				? (statement.declaration as Node | null)
				: statement;
		if (declaration?.type === 'VariableDeclaration')
			collect_declaration_bindings(scope, declaration, module_scope, tracked);
		else if (
			declaration?.type === 'FunctionDeclaration' ||
			declaration?.type === 'ClassDeclaration'
		) {
			const name = identifier_name(declaration.id as Node);
			if (name !== undefined) declare(scope, name, { kind: 'other' });
		} else if (statement.type === 'ImportDeclaration') collect_import_bindings(scope, statement);
	}
}

function collect_var_bindings(
	scope: Scope,
	node: Node | null | undefined,
	skip_roots: boolean
): void {
	if (!node || typeof node !== 'object') return;
	if (!skip_roots && (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression'))
		return;
	if (node.type === 'ClassDeclaration' || node.type === 'ClassExpression') return;
	if (node.type === 'VariableDeclaration' && (node as { kind?: string }).kind === 'var') {
		for (const declarator of node.declarations as Node[]) {
			const names = new Set<string>();
			pattern_names(declarator.id as Node, names);
			for (const name of names) declare(scope, name, { kind: 'other' });
		}
	}
	for (const child of children(node)) collect_var_bindings(scope, child, false);
}

function collect_block_bindings(scope: Scope, block: Node): void {
	for (const statement of (block.body as Node[] | undefined) ?? []) {
		if (statement.type === 'VariableDeclaration') {
			const kind = (statement as { kind?: string }).kind;
			if (kind === 'let' || kind === 'const') {
				for (const declarator of statement.declarations as Node[]) {
					const names = new Set<string>();
					pattern_names(declarator.id as Node, names);
					for (const name of names) {
						if (
							kind === 'const' &&
							declarator.id &&
							(declarator.id as Node).type === 'Identifier' &&
							declarator.init !== undefined
						)
							declare(scope, name, alias_binding(scope, declarator.init as Node));
						else declare(scope, name, { kind: 'other' });
					}
				}
			}
		} else if (statement.type === 'FunctionDeclaration' || statement.type === 'ClassDeclaration') {
			const name = identifier_name(statement.id as Node);
			if (name !== undefined) declare(scope, name, { kind: 'other' });
		}
	}
}

function resolve_table(scope: Scope, name: string, seen: Set<Binding>): string | null {
	for (let current: Scope | null = scope; current; current = current.parent) {
		const binding = current.bindings.get(name);
		if (!binding) continue;
		if (seen.has(binding)) return null;
		seen.add(binding);
		if (binding.kind === 'table') return binding.target ?? name;
		if (binding.kind === 'alias' && binding.scope)
			return resolve_table(binding.scope, binding.target ?? '', seen);
		return null;
	}
	return null;
}

function mutated_tables(program: Node, tracked: ReadonlySet<string>): Set<string> {
	const module_scope = make_scope(null);
	collect_top_level_bindings(module_scope, program.body as Node[], tracked, true);
	collect_var_bindings(module_scope, program, true);
	const mutated = new Set<string>();
	const mark = (name: string | undefined, scope: Scope): void => {
		if (name === undefined) return;
		const table = resolve_table(scope, name, new Set<Binding>());
		if (table !== null) mutated.add(table);
	};
	const mark_pattern = (node: Node | null | undefined, scope: Scope): void => {
		if (!node) return;
		switch (node.type) {
			case 'MemberExpression':
				mark(root_identifier(node), scope);
				return;
			case 'ObjectPattern':
				for (const prop of node.properties as Node[])
					mark_pattern((prop.type === 'RestElement' ? prop.argument : prop.value) as Node, scope);
				return;
			case 'ArrayPattern':
				for (const element of node.elements as (Node | null)[]) mark_pattern(element, scope);
				return;
			case 'RestElement':
				mark_pattern(node.argument as Node, scope);
				return;
			case 'AssignmentPattern':
				mark_pattern(node.left as Node, scope);
				return;
			case 'Identifier':
				return;
		}
	};

	const visit = (node: Node, scope: Scope): void => {
		if (!node || typeof node !== 'object') return;
		let current = scope;
		if (
			node.type === 'FunctionDeclaration' ||
			node.type === 'FunctionExpression' ||
			node.type === 'ArrowFunctionExpression'
		) {
			const function_scope = make_scope(current);
			if (node.type !== 'ArrowFunctionExpression') {
				const id_name = identifier_name(node.id as Node);
				if (id_name !== undefined) declare(function_scope, id_name, { kind: 'other' });
			}
			for (const parameter of (node.params as Node[] | undefined) ?? []) {
				const names = new Set<string>();
				pattern_names(parameter, names);
				for (const name of names) declare(function_scope, name, { kind: 'other' });
			}
			if (node.body) {
				collect_var_bindings(function_scope, node.body as Node, false);
				if ((node.body as Node).type === 'BlockStatement')
					collect_block_bindings(function_scope, node.body as Node);
			}
			current = function_scope;
			for (const parameter of (node.params as Node[] | undefined) ?? []) visit(parameter, current);
			visit(node.body as Node, current);
			return;
		}
		if (node.type === 'BlockStatement' || node.type === 'StaticBlock') {
			const block_scope = make_scope(current);
			collect_block_bindings(block_scope, node);
			for (const child of children(node)) visit(child, block_scope);
			return;
		}
		if (
			node.type === 'ForStatement' ||
			node.type === 'ForInStatement' ||
			node.type === 'ForOfStatement'
		) {
			const loop_scope = make_scope(current);
			const declaration =
				node.type === 'ForStatement' ? (node.init as Node | null) : (node.left as Node | null);
			if (declaration?.type === 'VariableDeclaration') {
				const kind = (declaration as { kind?: string }).kind;
				if (kind === 'let' || kind === 'const') {
					for (const declarator of declaration.declarations as Node[]) {
						const names = new Set<string>();
						pattern_names(declarator.id as Node, names);
						for (const name of names) declare(loop_scope, name, { kind: 'other' });
					}
				}
			}
			for (const child of children(node)) visit(child, loop_scope);
			return;
		}
		if (node.type === 'CatchClause') {
			const catch_scope = make_scope(current);
			if (node.param) {
				const names = new Set<string>();
				pattern_names(node.param as Node, names);
				for (const name of names) declare(catch_scope, name, { kind: 'other' });
			}
			for (const child of children(node)) visit(child, catch_scope);
			return;
		}
		if (node.type === 'SwitchStatement') {
			const switch_scope = make_scope(current);
			for (const case_node of (node.cases as Node[] | undefined) ?? []) {
				for (const statement of (case_node.consequent as Node[] | undefined) ?? []) {
					if (statement.type === 'VariableDeclaration') {
						const kind = (statement as { kind?: string }).kind;
						if (kind === 'let' || kind === 'const') {
							for (const declarator of statement.declarations as Node[]) {
								const names = new Set<string>();
								pattern_names(declarator.id as Node, names);
								for (const name of names) declare(switch_scope, name, { kind: 'other' });
							}
						}
					} else if (
						statement.type === 'FunctionDeclaration' ||
						statement.type === 'ClassDeclaration'
					) {
						const name = identifier_name(statement.id as Node);
						if (name !== undefined) declare(switch_scope, name, { kind: 'other' });
					}
				}
			}
			visit(node.discriminant as Node, current);
			for (const case_node of (node.cases as Node[] | undefined) ?? [])
				visit(case_node, switch_scope);
			return;
		}
		switch (node.type) {
			case 'AssignmentExpression':
				mark_pattern(node.left as Node, current);
				break;
			case 'UpdateExpression':
			case 'UnaryExpression': {
				if (
					node.type === 'UnaryExpression' &&
					(node as { operator?: string }).operator !== 'delete'
				)
					break;
				mark(root_identifier(node.argument as Node), current);
				break;
			}
			case 'CallExpression': {
				let callee = unwrap(node.callee as Node);
				if (callee?.type === 'ChainExpression') callee = unwrap(callee.expression as Node);
				if (callee?.type === 'MemberExpression') {
					const method = (callee.property as { name?: string; value?: unknown }).name;
					const object = identifier_name(callee.object as Node);
					const arguments_ = (node.arguments as Node[] | undefined) ?? [];
					if (
						object !== undefined &&
						(object === 'Object' || object === 'Reflect') &&
						(method === 'assign' || method === 'defineProperty' || method === 'set')
					) {
						mark(root_identifier(arguments_[0]), current);
					} else if (method !== undefined && MUTATORS.has(method)) {
						mark(root_identifier(callee.object as Node), current);
					} else if (
						(method === 'call' || method === 'apply') &&
						(callee.object as Node)?.type === 'MemberExpression'
					) {
						const object_member = callee.object as Node;
						const function_name = (object_member.property as { name?: string }).name;
						if (function_name !== undefined && MUTATORS.has(function_name))
							mark(root_identifier(arguments_[0]), current);
					}
				}
				break;
			}
		}
		for (const child of children(node)) visit(child, current);
	};
	visit(program, module_scope);
	return mutated;
}

function module_tables(
	program: Node
): { node: Node; name: string; kind: 'set' | 'map' | 'array' }[] {
	const tables: { node: Node; name: string; kind: 'set' | 'map' | 'array' }[] = [];
	for (const statement of program.body as Node[]) {
		const decl =
			statement.type === 'ExportNamedDeclaration'
				? (statement.declaration as Node | null)
				: statement;
		if (decl?.type !== 'VariableDeclaration' || (decl as { kind?: string }).kind !== 'const')
			continue;
		for (const declarator of decl.declarations as Node[]) {
			const id = declarator.id as Node;
			if (id.type !== 'Identifier') continue;
			const name = (id as { name?: string }).name;
			if (name === undefined) continue;
			const kind = table_kind(declarator.init as Node | null);
			if (kind === null) continue;
			if (has_readonly_type(declarator)) continue;
			tables.push({ node: declarator, name, kind });
		}
	}
	return tables;
}

function rel_file(file: string): string {
	const at = file.lastIndexOf('/packages/');
	if (at !== -1) return file.slice(at + 1);
	if (file.startsWith('packages/')) return file;
	return file;
}

function exempted(file: string, name: string): boolean {
	const rel = rel_file(file);
	for (const [file_name, names] of LEGACY)
		if ((rel === file_name || rel.endsWith(`/${file_name}`)) && names.has(name)) return true;
	return false;
}

export const readonly_tables = {
	meta: {
		type: 'problem',
		docs: {
			description:
				'A module table that the module never mutates is typed readonly (ReadonlySet, ReadonlyMap, readonly T[]).'
		}
	},
	create(context: Context) {
		const file = (context.filename ?? context.getFilename?.() ?? '').replaceAll('\\', '/');
		if (!ALL_SOURCE.test(file) || file.endsWith('.svelte')) return {};
		return {
			Program(program: Node) {
				const tables = module_tables(program);
				if (tables.length === 0) return;
				const tracked = new Set(tables.map((table) => table.name));
				const mutated = mutated_tables(program, tracked);
				for (const table of tables) {
					if (mutated.has(table.name)) continue;
					if (exempted(file, table.name)) continue;
					const hint =
						table.kind === 'set'
							? 'ReadonlySet<T>'
							: table.kind === 'map'
								? 'ReadonlyMap<K, V>'
								: 'readonly T[]';
					context.report({ node: table.node, message: MESSAGE(table.name, hint) });
				}
			}
		};
	}
};
