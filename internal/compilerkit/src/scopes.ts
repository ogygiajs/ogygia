/**
 * The scopes of a module: which node opens which scope, what each declares, and the names no
 * scope declares (globals). It follows periscopic's `analyze`, with its `Scope`, and also reads
 * the TypeScript and class syntax a module may hold: a constructor's parameter property is a
 * parameter, a class `static {}` block and a `namespace` body each open their own scope (a `var`
 * in one stays in it), an `enum` and an `import x = …` declare their names, a namespace declares
 * its name only when no value of that name is declared (a value declared after it takes the name;
 * a type or an interface declares none), and `export { x } from '…'` declares nothing.
 *
 * @packageDocumentation
 */
import { extract_names, Scope } from 'periscopic';
import { walk } from 'zimmerframe';
import type { N } from './ast.ts';

/** Whether `node`, under `parent`, reads a binding (as `is-reference` decides). */
export function isReference(node: N, parent: N): boolean {
	if (node.type === 'MemberExpression') return !node.computed && isReference(node.object, node);
	if (node.type !== 'Identifier') return false;
	switch (parent?.type) {
		case 'MemberExpression':
			return parent.computed || node === parent.object;
		case 'MethodDefinition':
			return parent.computed;
		case 'MetaProperty':
			return parent.meta === node;
		case 'PropertyDefinition':
		case 'Property':
			return parent.computed || node === parent.value;
		case 'ExportSpecifier':
		case 'ImportSpecifier':
			return node === parent.local;
		case 'LabeledStatement':
		case 'BreakStatement':
		case 'ContinueStatement':
			return false;
		// A TypeScript declaration's own name declares it, and reads nothing.
		case 'TSModuleDeclaration':
		case 'TSEnumDeclaration':
		case 'TSEnumMember':
		case 'TSInterfaceDeclaration':
		case 'TSTypeAliasDeclaration':
		case 'TSImportEqualsDeclaration':
			return node !== parent.id;
		case 'TSQualifiedName':
			return node === parent.left;
		default:
			return true;
	}
}

/** A function parameter's names; a parameter property's are those of its parameter. */
function paramNames(param: N): Array<string> {
	return extract_names(param.type === 'TSParameterProperty' ? param.parameter : param);
}

/** The scopes of a module's program: each node that opens one, to it; the module's own; its globals. */
export function moduleScopes(program: N): {
	map: WeakMap<N, Scope>;
	scope: Scope;
	globals: Map<string, N>;
} {
	const map = new WeakMap<N, Scope>();
	const globals = new Map<string, N>();
	const scope = new Scope(null, false);
	const references: Array<[Scope, N]> = [];
	let current = scope;
	const push = (node: N, block: boolean): void => {
		current = new Scope(current, block);
		map.set(node, current);
	};

	walk(program, null, {
		_(node: N, context) {
			switch (node.type) {
				case 'Identifier': {
					const parent: N = context.path.at(-1);
					if (parent && isReference(node, parent)) references.push([current, node]);
					return;
				}
				case 'ImportDefaultSpecifier':
				case 'ImportSpecifier':
					current.declarations.set(node.local.name, node);
					return;
				case 'ExportNamedDeclaration':
					if (node.source) return;
					break;
				case 'FunctionExpression':
				case 'FunctionDeclaration':
				case 'ArrowFunctionExpression':
					if (node.type === 'FunctionDeclaration' && node.id)
						current.declarations.set(node.id.name, node);
					push(node, false);
					if (node.type === 'FunctionExpression' && node.id)
						current.declarations.set(node.id.name, node);
					for (const param of node.params)
						for (const name of paramNames(param)) current.declarations.set(name, node);
					break;
				case 'ForStatement':
				case 'ForInStatement':
				case 'ForOfStatement':
				case 'BlockStatement':
				case 'SwitchStatement':
					push(node, true);
					break;
				case 'StaticBlock':
				case 'TSModuleBlock':
					push(node, false);
					break;
				case 'TSModuleDeclaration': {
					// A namespace's name is the value it merges with, when one is declared.
					let id: N = node.kind === 'global' ? null : node.id;
					while (id?.type === 'TSQualifiedName') id = id.left;
					if (id?.type === 'Identifier' && !current.declarations.has(id.name))
						current.declarations.set(id.name, node);
					break;
				}
				case 'TSEnumDeclaration':
				case 'TSImportEqualsDeclaration':
					current.declarations.set(node.id.name, node);
					break;
				case 'ClassDeclaration':
				case 'VariableDeclaration':
					current.add_declaration(node);
					break;
				case 'CatchClause':
					push(node, true);
					if (node.param)
						for (const name of extract_names(node.param))
							current.declarations.set(name, node.param);
					break;
			}
			context.next();
			if (map.has(node) && current.parent) current = current.parent;
		}
	});

	for (let i = references.length - 1; i >= 0; --i) {
		const [at, reference] = references[i]!;
		if (!at.references.has(reference.name)) addReference(at, reference.name);
		if (!at.find_owner(reference.name)) globals.set(reference.name, reference);
	}
	return { map, scope, globals };
}

function addReference(scope: Scope, name: string): void {
	scope.references.add(name);
	if (scope.parent) addReference(scope.parent, name);
}
