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

type Leg = { file: string; names: ReadonlySet<string>; reason: string };

/** Scoped exemptions for tables that predate the rule; a new table never joins this list. */
const LEGACY: readonly Leg[] = [
	{
		file: 'packages/bake/src/bake.ts',
		names: new Set(['INDEX_EXTS']),
		reason:
			'INDEX_EXTS is an existing module table in packages/bake/src/bake.ts that this module never mutates (predates #2599)'
	},
	{
		file: 'packages/bake/src/bake.ts',
		names: new Set(['RESOLVE_EXTS']),
		reason:
			'RESOLVE_EXTS is an existing module table in packages/bake/src/bake.ts that this module never mutates (predates #2599)'
	},
	{
		file: 'packages/compiler/src/fouc-css.ts',
		names: new Set(['RESOLVE_SUFFIXES']),
		reason:
			'RESOLVE_SUFFIXES is an existing module table in packages/compiler/src/fouc-css.ts that this module never mutates (predates #2599)'
	},
	{
		file: 'packages/compiler/src/kit.ts',
		names: new Set(['LAYOUT_SERVER']),
		reason:
			'LAYOUT_SERVER is an existing module table in packages/compiler/src/kit.ts that this module never mutates (predates #2599)'
	},
	{
		file: 'packages/compiler/src/kit.ts',
		names: new Set(['LAYOUT_UNIVERSAL']),
		reason:
			'LAYOUT_UNIVERSAL is an existing module table in packages/compiler/src/kit.ts that this module never mutates (predates #2599)'
	},
	{
		file: 'packages/compiler/src/kit.ts',
		names: new Set(['PAGE_SERVER']),
		reason:
			'PAGE_SERVER is an existing module table in packages/compiler/src/kit.ts that this module never mutates (predates #2599)'
	},
	{
		file: 'packages/compiler/src/kit.ts',
		names: new Set(['PAGE_UNIVERSAL']),
		reason:
			'PAGE_UNIVERSAL is an existing module table in packages/compiler/src/kit.ts that this module never mutates (predates #2599)'
	},
	{
		file: 'packages/compiler/src/link/router-css.ts',
		names: new Set(['RESOLVE_SUFFIXES']),
		reason:
			'RESOLVE_SUFFIXES is an existing module table in packages/compiler/src/link/router-css.ts that this module never mutates (predates #2599)'
	},
	{
		file: 'packages/compiler/src/link/runtime-entry.ts',
		names: new Set(['FEATURE_ORDER']),
		reason:
			'FEATURE_ORDER is an existing module table in packages/compiler/src/link/runtime-entry.ts that this module never mutates (predates #2599)'
	},
	{
		file: 'packages/compiler/src/ownership-stamps.ts',
		names: new Set(['CHILD_KEYS']),
		reason:
			'CHILD_KEYS is an existing module table in packages/compiler/src/ownership-stamps.ts that this module never mutates (predates #2599)'
	},
	{
		file: 'packages/compiler/src/vite/kit-dirs.ts',
		names: new Set(['CONFIG_FILES']),
		reason:
			'CONFIG_FILES is an existing module table in packages/compiler/src/vite/kit-dirs.ts that this module never mutates (predates #2599)'
	},
	{
		file: 'packages/config/src/tsdown.ts',
		names: new Set(['SHARED']),
		reason:
			'SHARED is an existing module table in packages/config/src/tsdown.ts that this module never mutates (predates #2599)'
	},
	{
		file: 'packages/content/src/vite/index.ts',
		names: new Set(['DEFAULT_EXTENSIONS']),
		reason:
			'DEFAULT_EXTENSIONS is an existing module table in packages/content/src/vite/index.ts that this module never mutates (predates #2599)'
	},
	{
		file: 'packages/core/src/contract/hydration-hazards.ts',
		names: new Set(['BROWSER_READS']),
		reason:
			'BROWSER_READS is an existing module table in packages/core/src/contract/hydration-hazards.ts that this module never mutates (predates #2599)'
	},
	{
		file: 'packages/core/src/contract/markup-text.ts',
		names: new Set(['RUNTIME_MARKS']),
		reason:
			'RUNTIME_MARKS is an existing module table in packages/core/src/contract/markup-text.ts that this module never mutates (predates #2599)'
	},
	{
		file: 'packages/core/src/open-elements.ts',
		names: new Set(['HEADINGS']),
		reason:
			'HEADINGS is an existing module table in packages/core/src/open-elements.ts that this module never mutates (predates #2599)'
	},
	{
		file: 'packages/core/src/server/dead-kit-resolves.ts',
		names: new Set(['SCRIPT_BYTES']),
		reason:
			'SCRIPT_BYTES is an existing module table in packages/core/src/server/dead-kit-resolves.ts that this module never mutates (predates #2599)'
	},
	{
		file: 'packages/core/src/server/page-stream.ts',
		names: new Set(['BODY_CLOSE_BYTES']),
		reason:
			'BODY_CLOSE_BYTES is an existing module table in packages/core/src/server/page-stream.ts that this module never mutates (predates #2599)'
	},
	{
		file: 'packages/devtools/src/devtools/ledger-dom.ts',
		names: new Set(['DOCK_MARKS']),
		reason:
			'DOCK_MARKS is an existing module table in packages/devtools/src/devtools/ledger-dom.ts that this module never mutates (predates #2599)'
	},
	{
		file: 'packages/devtools/src/devtools/styles.ts',
		names: new Set(['STATES']),
		reason:
			'STATES is an existing module table in packages/devtools/src/devtools/styles.ts that this module never mutates (predates #2599)'
	},
	{
		file: 'packages/devtools/src/profiler/crypto.ts',
		names: new Set(['MAGIC']),
		reason:
			'MAGIC is an existing module table in packages/devtools/src/profiler/crypto.ts that this module never mutates (predates #2599)'
	},
	{
		file: 'packages/devtools/src/profiler/index.ts',
		names: new Set(['REPORT_IDENTITY']),
		reason:
			'REPORT_IDENTITY is an existing module table in packages/devtools/src/profiler/index.ts that this module never mutates (predates #2599)'
	},
	{
		file: 'packages/devtools/src/profiler/index.ts',
		names: new Set(['SCRIPT_MODULE_EXTS']),
		reason:
			'SCRIPT_MODULE_EXTS is an existing module table in packages/devtools/src/profiler/index.ts that this module never mutates (predates #2599)'
	},
	{
		file: 'packages/devtools/src/profiler/ledger.ts',
		names: new Set(['REGEXP_METHODS']),
		reason:
			'REGEXP_METHODS is an existing module table in packages/devtools/src/profiler/ledger.ts that this module never mutates (predates #2599)'
	},
	{
		file: 'packages/devtools/src/profiler/patterns.ts',
		names: new Set(['RULES']),
		reason:
			'RULES is an existing module table in packages/devtools/src/profiler/patterns.ts that this module never mutates (predates #2599)'
	},
	{
		file: 'packages/devtools/src/profiler/source-scan.ts',
		names: new Set(['WRITE_VERBS']),
		reason:
			'WRITE_VERBS is an existing module table in packages/devtools/src/profiler/source-scan.ts that this module never mutates (predates #2599)'
	},
	{
		file: 'packages/devtools/src/profiler/visit.ts',
		names: new Set(['RESOURCE_TYPES']),
		reason:
			'RESOURCE_TYPES is an existing module table in packages/devtools/src/profiler/visit.ts that this module never mutates (predates #2599)'
	},
	{
		file: 'packages/federation/src/shared-state.ts',
		names: new Set(['KEYED_WRITES']),
		reason:
			'KEYED_WRITES is an existing module table in packages/federation/src/shared-state.ts that this module never mutates (predates #2599)'
	},
	{
		file: 'packages/insights/src/third-party.ts',
		names: new Set(['KNOWN']),
		reason:
			'KNOWN is an existing module table in packages/insights/src/third-party.ts that this module never mutates (predates #2599)'
	},
	{
		file: 'packages/machine/src/stage.ts',
		names: new Set(['STAGE_COMPILED']),
		reason:
			'STAGE_COMPILED is an existing module table in packages/machine/src/stage.ts that this module never mutates (predates #2599)'
	},
	{
		file: 'packages/postrender/src/backends/define.ts',
		names: new Set(['CAPS_CONSISTENCY']),
		reason:
			'CAPS_CONSISTENCY is an existing module table in packages/postrender/src/backends/define.ts that this module never mutates (predates #2599)'
	},
	{
		file: 'packages/postrender/src/backends/define.ts',
		names: new Set(['CAPS_TTL']),
		reason:
			'CAPS_TTL is an existing module table in packages/postrender/src/backends/define.ts that this module never mutates (predates #2599)'
	},
	{
		file: 'packages/postrender/src/tags.ts',
		names: new Set(['OPTIONAL_ORDER']),
		reason:
			'OPTIONAL_ORDER is an existing module table in packages/postrender/src/tags.ts that this module never mutates (predates #2599)'
	},
	{
		file: 'packages/tooling/src/e2e/run.ts',
		names: new Set(['EXCLUSIVE']),
		reason:
			'EXCLUSIVE is an existing module table in packages/tooling/src/e2e/run.ts that this module never mutates (predates #2599)'
	}
];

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

function resolve_table(scope: Scope, name: string, seen: Set<string>): string | null {
	if (seen.has(name)) return null;
	seen.add(name);
	for (let current: Scope | null = scope; current; current = current.parent) {
		const binding = current.bindings.get(name);
		if (!binding) continue;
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
		const table = resolve_table(scope, name, new Set());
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
		if (node.type === 'BlockStatement') {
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
	return LEGACY.some(
		(leg) => (rel === leg.file || rel.endsWith(`/${leg.file}`)) && leg.names.has(name)
	);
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
