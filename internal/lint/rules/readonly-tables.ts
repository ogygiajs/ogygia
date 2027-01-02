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
		names: new Set(['INDEX_EXTS', 'RESOLVE_EXTS']),
		reason: 'module table predates #2599; the module never mutates it'
	},
	{
		file: 'packages/compiler/src/fouc-css.ts',
		names: new Set(['RESOLVE_SUFFIXES']),
		reason: 'module table predates #2599; the module never mutates it'
	},
	{
		file: 'packages/compiler/src/kit.ts',
		names: new Set(['LAYOUT_SERVER', 'LAYOUT_UNIVERSAL', 'PAGE_SERVER', 'PAGE_UNIVERSAL']),
		reason: 'module table predates #2599; the module never mutates it'
	},
	{
		file: 'packages/compiler/src/link/router-css.ts',
		names: new Set(['RESOLVE_SUFFIXES']),
		reason: 'module table predates #2599; the module never mutates it'
	},
	{
		file: 'packages/compiler/src/link/runtime-entry.ts',
		names: new Set(['FEATURE_ORDER']),
		reason: 'module table predates #2599; the module never mutates it'
	},
	{
		file: 'packages/compiler/src/ownership-stamps.ts',
		names: new Set(['CHILD_KEYS']),
		reason: 'module table predates #2599; the module never mutates it'
	},
	{
		file: 'packages/compiler/src/vite/kit-dirs.ts',
		names: new Set(['CONFIG_FILES']),
		reason: 'module table predates #2599; the module never mutates it'
	},
	{
		file: 'packages/config/src/tsdown.ts',
		names: new Set(['SHARED']),
		reason: 'module table predates #2599; the module never mutates it'
	},
	{
		file: 'packages/content/src/vite/index.ts',
		names: new Set(['DEFAULT_EXTENSIONS']),
		reason: 'module table predates #2599; the module never mutates it'
	},
	{
		file: 'packages/core/src/contract/hydration-hazards.ts',
		names: new Set(['BROWSER_READS']),
		reason: 'module table predates #2599; the module never mutates it'
	},
	{
		file: 'packages/core/src/contract/markup-text.ts',
		names: new Set(['RUNTIME_MARKS']),
		reason: 'module table predates #2599; the module never mutates it'
	},
	{
		file: 'packages/core/src/open-elements.ts',
		names: new Set(['HEADINGS']),
		reason: 'module table predates #2599; the module never mutates it'
	},
	{
		file: 'packages/core/src/server/dead-kit-resolves.ts',
		names: new Set(['SCRIPT_BYTES']),
		reason: 'module table predates #2599; the module never mutates it'
	},
	{
		file: 'packages/core/src/server/page-stream.ts',
		names: new Set(['BODY_CLOSE_BYTES']),
		reason: 'module table predates #2599; the module never mutates it'
	},
	{
		file: 'packages/devtools/src/devtools/ledger-dom.ts',
		names: new Set(['DOCK_MARKS']),
		reason: 'module table predates #2599; the module never mutates it'
	},
	{
		file: 'packages/devtools/src/devtools/styles.ts',
		names: new Set(['STATES']),
		reason: 'module table predates #2599; the module never mutates it'
	},
	{
		file: 'packages/devtools/src/profiler/crypto.ts',
		names: new Set(['MAGIC']),
		reason: 'module table predates #2599; the module never mutates it'
	},
	{
		file: 'packages/devtools/src/profiler/index.ts',
		names: new Set(['REPORT_IDENTITY', 'SCRIPT_MODULE_EXTS']),
		reason: 'module table predates #2599; the module never mutates it'
	},
	{
		file: 'packages/devtools/src/profiler/ledger.ts',
		names: new Set(['REGEXP_METHODS']),
		reason: 'module table predates #2599; the module never mutates it'
	},
	{
		file: 'packages/devtools/src/profiler/patterns.ts',
		names: new Set(['RULES']),
		reason: 'module table predates #2599; the module never mutates it'
	},
	{
		file: 'packages/devtools/src/profiler/source-scan.ts',
		names: new Set(['WRITE_VERBS']),
		reason: 'module table predates #2599; the module never mutates it'
	},
	{
		file: 'packages/devtools/src/profiler/visit.ts',
		names: new Set(['RESOURCE_TYPES']),
		reason: 'module table predates #2599; the module never mutates it'
	},
	{
		file: 'packages/federation/src/shared-state.ts',
		names: new Set(['KEYED_WRITES']),
		reason: 'module table predates #2599; the module never mutates it'
	},
	{
		file: 'packages/insights/src/third-party.ts',
		names: new Set(['KNOWN']),
		reason: 'module table predates #2599; the module never mutates it'
	},
	{
		file: 'packages/machine/src/stage.ts',
		names: new Set(['STAGE_COMPILED']),
		reason: 'module table predates #2599; the module never mutates it'
	},
	{
		file: 'packages/postrender/src/backends/define.ts',
		names: new Set(['CAPS_CONSISTENCY', 'CAPS_TTL']),
		reason: 'module table predates #2599; the module never mutates it'
	},
	{
		file: 'packages/postrender/src/tags.ts',
		names: new Set(['OPTIONAL_ORDER']),
		reason: 'module table predates #2599; the module never mutates it'
	},
	{
		file: 'packages/tooling/src/e2e/run.ts',
		names: new Set(['EXCLUSIVE']),
		reason: 'module table predates #2599; the module never mutates it'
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

function pattern_roots(node: Node | null | undefined, into: Set<string>): void {
	if (!node) return;
	switch (node.type) {
		case 'Identifier':
			into.add((node as { name: string }).name);
			return;
		case 'MemberExpression': {
			const root = root_identifier(node);
			if (root !== undefined) into.add(root);
			return;
		}
		case 'ObjectPattern':
			for (const prop of node.properties as Node[])
				pattern_roots((prop.type === 'RestElement' ? prop.argument : prop.value) as Node, into);
			return;
		case 'ArrayPattern':
			for (const element of node.elements as (Node | null)[]) pattern_roots(element, into);
			return;
		case 'RestElement':
			pattern_roots(node.argument as Node, into);
			return;
		case 'AssignmentPattern':
			pattern_roots(node.left as Node, into);
	}
}

function root_identifier(node: Node | null | undefined): string | undefined {
	const n = unwrap(node);
	if (n?.type === 'Identifier') return (n as { name?: string }).name;
	if (n?.type === 'MemberExpression') {
		const computed = (n as { computed?: boolean }).computed;
		const object = n.object as Node;
		if (computed) {
			const property = unwrap(n.property as Node);
			if (property?.type !== 'Literal' && property?.type !== 'TemplateLiteral') {
				const direct = root_identifier(object);
				if (direct !== undefined) return direct;
			}
		}
		return root_identifier(object);
	}
	if (n?.type === 'ChainExpression') return root_identifier(n.expression as Node);
	return undefined;
}

type Alias = Map<string, string>;

function resolve_name(aliases: Alias, name: string): string {
	let current = name;
	const seen = new Set<string>();
	while (aliases.has(current) && !seen.has(current)) {
		seen.add(current);
		current = aliases.get(current)!;
	}
	return current;
}

function collect_aliases(program: Node, tracked: ReadonlySet<string>): Alias {
	const aliases: Alias = new Map();
	const visit = (node: Node): void => {
		if (node.type === 'VariableDeclaration' && (node as { kind?: string }).kind === 'const') {
			for (const declarator of node.declarations as Node[]) {
				const id = declarator.id as Node;
				const init = unwrap(declarator.init as Node | null);
				if (id.type !== 'Identifier' || init?.type !== 'Identifier') continue;
				const from = init.name as string;
				const to = id.name as string;
				if (tracked.has(from) || aliases.has(from)) aliases.set(to, aliases.get(from) ?? from);
			}
		}
		for (const child of children(node)) visit(child);
	};
	visit(program);
	return aliases;
}

/** Names of module tables mutated somewhere in the module, following simple `const alias = table` copies. */
function mutated_tables(program: Node, tracked: ReadonlySet<string>): Set<string> {
	const aliases = collect_aliases(program, tracked);
	const mutated = new Set<string>();
	const mark = (name: string | undefined): void => {
		if (name === undefined) return;
		const resolved = resolve_name(aliases, name);
		if (tracked.has(resolved)) mutated.add(resolved);
	};
	const mark_pattern = (node: Node | null | undefined): void => {
		const names = new Set<string>();
		pattern_roots(node, names);
		for (const name of names) mark(name);
	};
	const visit = (node: Node): void => {
		switch (node.type) {
			case 'AssignmentExpression':
				mark_pattern(node.left as Node);
				break;
			case 'UpdateExpression':
			case 'UnaryExpression': {
				const argument = node.argument as Node | undefined;
				if (
					node.type === 'UnaryExpression' &&
					(node as { operator?: string }).operator !== 'delete'
				)
					break;
				const root = root_identifier(argument);
				mark(root);
				break;
			}
			case 'CallExpression': {
				let callee = unwrap(node.callee as Node);
				if (callee?.type === 'ChainExpression') callee = unwrap(callee.expression as Node);
				if (callee?.type === 'MemberExpression') {
					const method = (callee.property as { name?: string }).name;
					if (method !== undefined && MUTATORS.has(method)) {
						mark(root_identifier(callee.object as Node));
					} else if (
						(method === 'call' || method === 'apply') &&
						(callee.object as Node)?.type === 'MemberExpression'
					) {
						const object_member = callee.object as Node;
						const fn_name = (object_member.property as { name?: string }).name;
						if (fn_name !== undefined && MUTATORS.has(fn_name)) {
							const target = (node.arguments as Node[])[0];
							mark(root_identifier(target));
						}
					} else if (method === 'assign' || method === 'defineProperty' || method === 'set') {
						const object = identifier_name(callee.object as Node);
						if (object === 'Object' || object === 'Reflect') {
							const target = (node.arguments as Node[])[0];
							mark(root_identifier(target));
						}
					}
				}
				break;
			}
		}
		for (const child of children(node)) visit(child);
	};
	visit(program);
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
					context.report({
						node: table.node,
						message: MESSAGE(table.name, hint)
					});
				}
			}
		};
	}
};
