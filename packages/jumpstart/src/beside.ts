import { analyze, type Scope } from 'periscopic';
import type { ESTree } from 'vite';

/** Rolldown's parser, as a plugin's `this.parse`. */
export type Parse = (
	code: string,
	options: { sourceType: 'module' | 'commonjs' | 'unambiguous' }
) => ESTree.Program;

type Node = { type: string } & Record<string, unknown>;

const HINT_RE = /import\.meta|__dirname|__filename/;
const SCHEME_RE = /^[a-zA-Z][\w+.-]*:/;
const RELATIVE_RE = /^\.\.?\//;
const OWN_NAMES: ReadonlySet<string> = new Set(['__dirname', '__filename']);
const OWN_META: ReadonlySet<string> = new Set(['url', 'dirname', 'filename']);
const JOINS: ReadonlySet<string> = new Set(['join', 'resolve']);
const FUNCTION_TYPES: ReadonlySet<string> = new Set([
	'FunctionDeclaration',
	'FunctionExpression',
	'ArrowFunctionExpression'
]);
const BINDERS: ReadonlySet<string> = new Set(['VariableDeclarator', 'AssignmentExpression']);
const READS: ReadonlySet<string> = new Set([
	'CallExpression',
	'NewExpression',
	'BinaryExpression',
	'TemplateLiteral'
]);
const SOURCE_TYPES = { es: 'module', cjs: 'commonjs', unknown: 'unambiguous' } as const;

/**
 * Does the module `code` (its format `format`, parsed with `parse`) read a path beside its own
 * module: `new URL('./x', import.meta.url)`, `join(__dirname, name)`, its folder (from
 * `import.meta.url`, `__dirname`, …) joined where it is found or held in a variable and joined, a
 * `createRequire` require of a relative path, `import.meta.resolve('./x')`? A variable is the one
 * its scope binds, so a short name another function binds is another variable. A bundled module
 * that reads beside itself looks in the bundle's folder instead of its package's.
 */
export function reads_beside(
	code: string,
	format: 'es' | 'cjs' | 'unknown' | undefined,
	parse: Parse
): boolean {
	if (!HINT_RE.test(code)) return false;
	const program = parse(code, { sourceType: SOURCE_TYPES[format ?? 'unknown'] });
	return new Reads(program).beside();
}

class Reads {
	readonly #program: ESTree.Program;
	readonly #map: WeakMap<object, Scope>;
	readonly #root: Scope;
	readonly #places = new Map<Scope | null, Set<string>>();
	readonly #requires = new Map<Scope | null, Set<string>>();

	constructor(program: ESTree.Program) {
		this.#program = program;
		const { map, scope } = analyze(program as never);
		this.#map = map as WeakMap<object, Scope>;
		this.#root = scope;
	}

	beside(): boolean {
		const binders: [Node, Scope][] = [];
		const reads: [Node, Scope][] = [];
		const stack: [unknown, Scope][] = [[this.#program, this.#root]];
		while (stack.length > 0) {
			const [value, outer] = stack.pop()!;
			if (Array.isArray(value)) {
				for (const v of value) stack.push([v, outer]);
				continue;
			}
			if (typeof value !== 'object' || value === null) continue;
			const node = value as Node;
			if (typeof node.type !== 'string') continue;
			const scope = this.#map.get(node) ?? outer;
			if (BINDERS.has(node.type)) binders.push([node, scope]);
			else if (READS.has(node.type)) reads.push([node, scope]);
			for (const key in node) if (key !== 'type') stack.push([node[key], scope]);
		}
		let open = binders;
		while (open.length > 0) {
			const before = open.length;
			open = open.filter(([node, scope]) => !this.#bind(node, scope));
			if (open.length === before) break;
		}
		return reads.some(([node, scope]) => this.#reads(node, scope));
	}

	#bind(node: Node, scope: Scope): boolean {
		let target: unknown;
		let value: unknown;
		if (node.type === 'VariableDeclarator') [target, value] = [node.id, node.init];
		else if (node.type === 'AssignmentExpression' && node.operator === '=')
			[target, value] = [node.left, node.right];
		else return false;
		const name = identifier(target);
		if (name === null || value === null || value === undefined) return false;
		let into: Map<Scope | null, Set<string>>;
		if (create_require(value)) into = this.#requires;
		else if (this.#holds(value, scope)) into = this.#places;
		else return false;
		const owner = scope.find_owner(name);
		const names = into.get(owner) ?? new Set();
		into.set(owner, names);
		if (names.has(name)) return false;
		names.add(name);
		return true;
	}

	#reads(node: Node, scope: Scope): boolean {
		if (node.type === 'CallExpression') {
			const args = node.arguments as unknown[];
			const callee = unparen(node.callee) as Node;
			if (JOINS.has(callee_name(callee) ?? '') && args.length >= 2 && this.#holds(args[0], scope))
				return true;
			if (!relative(args[0])) return false;
			if (meta(callee, 'resolve') || create_require(callee)) return true;
			const required = callee.type === 'MemberExpression' ? member(callee, 'resolve') : callee;
			return required !== null && this.#bound(this.#requires, required, scope);
		}
		if (node.type === 'NewExpression') {
			const args = node.arguments as unknown[];
			return (
				callee_name(unparen(node.callee) as Node) === 'URL' &&
				args.length >= 2 &&
				this.#place(args[1], scope) &&
				url(args[0])
			);
		}
		if (node.type === 'BinaryExpression')
			return node.operator === '+' && this.#place(node.left, scope) && text(node.right);
		if (node.type === 'TemplateLiteral')
			return (node.expressions as unknown[]).some((e) => this.#place(e, scope));
		return false;
	}

	#place(value: unknown, scope: Scope): boolean {
		const node = unparen(value) as Node | null;
		if (node === null || typeof node !== 'object') return false;
		if (OWN_META.has(meta_name(node) ?? '')) return true;
		const name = identifier(node);
		if (name === null) return false;
		if (OWN_NAMES.has(name) && scope.find_owner(name) === null) return true;
		return this.#bound(this.#places, node, scope);
	}

	#holds(value: unknown, scope: Scope): boolean {
		const stack: unknown[] = [value];
		while (stack.length > 0) {
			const v = stack.pop();
			if (Array.isArray(v)) {
				stack.push(...v);
				continue;
			}
			if (typeof v !== 'object' || v === null) continue;
			const node = v as Node;
			if (typeof node.type !== 'string' || FUNCTION_TYPES.has(node.type)) continue;
			if (this.#place(node, scope)) return true;
			for (const key in node) if (key !== 'type') stack.push(node[key]);
		}
		return false;
	}

	#bound(of: Map<Scope | null, Set<string>>, node: unknown, scope: Scope): boolean {
		const name = identifier(node);
		return name !== null && of.get(scope.find_owner(name))?.has(name) === true;
	}
}

function unparen(node: unknown): unknown {
	let n = node as Node | null | undefined;
	while (n?.type === 'ParenthesizedExpression') n = n.expression as Node;
	return n;
}

function identifier(node: unknown): string | null {
	const n = unparen(node) as Node | null | undefined;
	return n?.type === 'Identifier' && typeof n.name === 'string' ? n.name : null;
}

function meta_name(node: Node): string | null {
	if (node.type !== 'MemberExpression' || node.computed === true) return null;
	const object = node.object as Node;
	if (object.type !== 'MetaProperty' || identifier((object as Node).meta) !== 'import') return null;
	return identifier(node.property);
}

function meta(node: Node, name: string): boolean {
	return meta_name(node) === name;
}

function member(node: Node, name: string): unknown {
	return node.computed !== true && identifier(node.property) === name ? node.object : null;
}

function callee_name(node: Node): string | null {
	if (node.type === 'MemberExpression' && node.computed !== true) return identifier(node.property);
	return identifier(node);
}

function create_require(value: unknown): boolean {
	const node = unparen(value) as Node | null | undefined;
	return (
		node?.type === 'CallExpression' && callee_name(unparen(node.callee) as Node) === 'createRequire'
	);
}

function head(value: unknown): string | null {
	const node = unparen(value) as Node | null | undefined;
	if (node?.type === 'Literal' && typeof node.value === 'string') return node.value;
	if (node?.type === 'TemplateLiteral') {
		const first = (node.quasis as { value: { cooked?: string | null; raw: string } }[])[0];
		return first?.value.cooked ?? first?.value.raw ?? '';
	}
	return null;
}

function text(value: unknown): boolean {
	return head(value) !== null;
}

function relative(value: unknown): boolean {
	const start = head(value);
	return start !== null && RELATIVE_RE.test(start);
}

function url(value: unknown): boolean {
	const start = head(value);
	if (start !== null) return !SCHEME_RE.test(start) && !start.startsWith('/');
	const node = unparen(value) as Node | null | undefined;
	return node?.type === 'Identifier' || node?.type === 'MemberExpression';
}
