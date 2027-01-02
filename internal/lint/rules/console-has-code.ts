/**
 * `ogygia/console-has-code` (#2601): a console warning or error from package source carries a
 * message code: it prints through the messages helper (`OgygiaError`, `warn`, `line`, `code_line`,
 * `code_link`) or carries an `ogygiajs.dev/e/` link. A plain string is a failure with no code to
 * look up and nothing a reader can match on.
 *
 * Read syntactically (the linter has no types): an argument is coded when it is a helper call, a
 * `new OgygiaError(…)` (or its `.message`), a string or template holding the docs link host, or a
 * local binding whose initializer is one of those. A site that is truly fine says why on the line
 * before: `// oxlint-disable-next-line ogygia/console-has-code -- <reason>`.
 */

import { ALL_SOURCE, type Context, type Node } from './shared.ts';

const HELPERS: ReadonlySet<string> = new Set([
	'OgygiaError',
	'warn',
	'line',
	'code_line',
	'code_link'
]);
const LINK = /ogygiajs\.dev\/e\//i;
const MESSAGE_CONSOLE =
	'console.warn / console.error must print a coded message: go through the messages helper (OgygiaError, warn, line, code_line, code_link) or carry an https://ogygiajs.dev/e/<code> link.';

const FUNCTIONS: ReadonlySet<string> = new Set([
	'FunctionDeclaration',
	'FunctionExpression',
	'ArrowFunctionExpression'
]);
const SCOPES: ReadonlySet<string> = new Set([
	'Program',
	'BlockStatement',
	'SwitchCase',
	'StaticBlock'
]);

const name_of = (n: unknown): string | undefined =>
	(n as Node | undefined)?.type === 'Identifier' ? (n as { name: string }).name : undefined;

function bare(e: Node | null | undefined): Node | undefined {
	while (
		e?.type === 'ParenthesizedExpression' ||
		e?.type === 'TSAsExpression' ||
		e?.type === 'TSSatisfiesExpression' ||
		e?.type === 'TSNonNullExpression' ||
		e?.type === 'ChainExpression'
	)
		e = e.expression as Node;
	return e ?? undefined;
}

function pattern_names(p: Node | null | undefined, into: Set<string>): void {
	if (!p) return;
	switch (p.type) {
		case 'Identifier':
			into.add((p as { name: string }).name);
			return;
		case 'AssignmentPattern':
			pattern_names(p.left as Node, into);
			return;
		case 'RestElement':
			pattern_names(p.argument as Node, into);
			return;
		case 'ArrayPattern':
			for (const el of p.elements as (Node | null)[]) pattern_names(el, into);
			return;
		case 'ObjectPattern':
			for (const prop of p.properties as Node[])
				pattern_names((prop.type === 'RestElement' ? prop.argument : prop.value) as Node, into);
			return;
		case 'TSParameterProperty':
			pattern_names(p.parameter as Node, into);
	}
}

/** The initializer a name is declared with in the nearest enclosing scope, or null when the name
 *  is a parameter or declared with no initializer; `undefined` when no local declaration is found. */
function declaration_init(id: Node): Node | null | undefined {
	const name = (id as { name: string }).name;
	let n = id.parent as Node | undefined;
	while (n) {
		if (FUNCTIONS.has(n.type)) {
			const names = new Set<string>();
			for (const p of n.params as Node[]) pattern_names(p, names);
			if (names.has(name)) return null;
		}
		if (n.type === 'CatchClause') {
			const names = new Set<string>();
			pattern_names(n.param as Node | null, names);
			if (names.has(name)) return null;
		}
		if (SCOPES.has(n.type)) {
			const body =
				n.type === 'SwitchCase' ? (n.consequent as Node[]) : (n.body as unknown as Node[]);
			for (const s of body ?? []) {
				const decl =
					s.type === 'ExportNamedDeclaration' && s.declaration ? (s.declaration as Node) : s;
				if (decl.type !== 'VariableDeclaration') continue;
				for (const d of decl.declarations as Node[]) {
					const dname = name_of(d.id);
					if (dname !== name) continue;
					return (d.init as Node | null) ?? null;
				}
			}
		}
		if (n.type === 'ForStatement' && n.init) {
			const init = n.init as Node;
			if (init.type === 'VariableDeclaration')
				for (const d of init.declarations as Node[]) {
					if (name_of(d.id) === name) return (d.init as Node | null) ?? null;
				}
		}
		if (n.type === 'ForOfStatement' || n.type === 'ForInStatement') {
			const left = n.left as Node;
			if (left.type === 'VariableDeclaration')
				for (const d of left.declarations as Node[]) {
					if (name_of(d.id) === name) return null;
				}
		}
		n = n.parent as Node | undefined;
	}
	return undefined;
}

function coded(node: Node | null | undefined, seen: Set<string>): boolean {
	const e = bare(node);
	if (!e) return false;
	switch (e.type) {
		case 'Literal': {
			const value = (e as { value?: unknown }).value;
			return typeof value === 'string' && LINK.test(value);
		}
		case 'TemplateLiteral': {
			const quasis = e.quasis as { value?: { raw?: string; cooked?: string } }[];
			if (quasis.some((q) => LINK.test(q.value?.raw ?? q.value?.cooked ?? ''))) return true;
			return (e.expressions as Node[]).some((x) => coded(x, seen));
		}
		case 'BinaryExpression':
			return coded(e.left as Node, seen) || coded(e.right as Node, seen);
		case 'NewExpression': {
			const callee = e.callee as Node;
			const name =
				callee.type === 'Identifier'
					? (callee as { name: string }).name
					: callee.type === 'MemberExpression' && !callee.computed
						? name_of(callee.property)
						: undefined;
			return name === 'OgygiaError';
		}
		case 'CallExpression': {
			const callee = bare(e.callee as Node);
			if (callee?.type === 'Identifier' && HELPERS.has((callee as { name: string }).name))
				return true;
			if (
				callee?.type === 'MemberExpression' &&
				!callee.computed &&
				name_of(callee.property) === 'OgygiaError'
			)
				return true;
			return false;
		}
		case 'MemberExpression': {
			const property = name_of(e.property);
			if (property === 'message') return coded(e.object as Node, seen);
			return false;
		}
		case 'Identifier': {
			const name = (e as { name: string }).name;
			if (seen.has(name)) return false;
			const init = declaration_init(e);
			if (init === null || init === undefined) {
				// (a name resolving to a helper import must be called; a plain binding is not code)
				return false;
			}
			seen.add(name);
			const result = coded(init, seen);
			seen.delete(name);
			return result;
		}
		default:
			return false;
	}
}

function is_console_call(node: Node): boolean {
	const callee = bare(node.callee as Node);
	if (callee?.type !== 'MemberExpression' || callee.computed) return false;
	const object = callee.object as Node;
	if (object.type !== 'Identifier' || (object as { name: string }).name !== 'console') return false;
	const property = name_of(callee.property);
	return property === 'warn' || property === 'error';
}

export const console_has_code = {
	meta: {
		type: 'problem',
		docs: {
			description:
				'console.warn / console.error in package source prints a coded message or carries its docs link.'
		}
	},
	create(context: Context) {
		const file = (context.filename ?? context.getFilename?.() ?? '').replaceAll('\\', '/');
		if (!ALL_SOURCE.test(file)) return {};
		return {
			CallExpression(node: Node) {
				if (!is_console_call(node)) return;
				const args = node.arguments as Node[];
				if (args.some((arg) => coded(arg, new Set()))) return;
				context.report({ node, message: MESSAGE_CONSOLE });
			}
		};
	}
};
