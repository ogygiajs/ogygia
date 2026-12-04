import { parse_module, type AstNode } from '../parse/oxc.ts';

type Node = AstNode & Record<string, unknown>;

const FUNCTION_TYPES: ReadonlySet<string> = new Set([
	'FunctionDeclaration',
	'FunctionExpression',
	'ArrowFunctionExpression'
]);
const WRAPPERS: ReadonlySet<string> = new Set([
	'ParenthesizedExpression',
	'TSAsExpression',
	'TSSatisfiesExpression',
	'TSNonNullExpression'
]);

const KEYS_THAT_ARE_NOT_DATA: readonly string[] = ['then', '__proto__'];

const NAMES_THAT_RUN_TEXT: ReadonlySet<string> = new Set(['eval', 'Function']);

function runs_text(n: Node): boolean {
	if (n.type === 'Identifier' && NAMES_THAT_RUN_TEXT.has(n.name as string)) return true;
	for (const [k, v] of Object.entries(n)) {
		if (k === 'parent' || !v || typeof v !== 'object') continue;
		for (const c of (Array.isArray(v) ? v : [v]) as Node[])
			if (c && typeof c.type === 'string' && runs_text(c)) return true;
	}
	return false;
}

const unwrap = (n: Node | null | undefined): Node | null => {
	let at = n ?? null;
	while (at && WRAPPERS.has(at.type)) at = at.expression as Node;
	return at;
};

function literal_keys(n: Node | null): Set<string> | null {
	const o = unwrap(n);
	if (!o || o.type !== 'ObjectExpression') return null;
	const keys = new Set<string>();
	for (const p of o.properties as Node[]) {
		if (p.type !== 'Property') return null;
		const key = p.key as Node;
		if (!p.computed && key.type === 'Identifier') keys.add(key.name as string);
		else if (key.type === 'Literal' && typeof key.value === 'string') keys.add(key.value);
		else if (key.type === 'Literal' && typeof key.value === 'number') keys.add(String(key.value));
		else return null;
	}
	for (const k of KEYS_THAT_ARE_NOT_DATA) if (keys.has(k)) return null;
	return keys;
}

function returns_of(body: Node, out: Node[]): void {
	for (const [k, v] of Object.entries(body)) {
		if (k === 'parent' || !v || typeof v !== 'object') continue;
		for (const c of (Array.isArray(v) ? v : [v]) as Node[]) {
			if (!c || typeof c.type !== 'string') continue;
			if (FUNCTION_TYPES.has(c.type) || c.type === 'ClassBody') continue;
			if (c.type === 'ReturnStatement') out.push(c);
			returns_of(c, out);
		}
	}
}

function function_keys(fn: Node): Set<string> | null {
	if (!FUNCTION_TYPES.has(fn.type) || fn.generator) return null;
	const body = fn.body as Node | null;
	if (!body) return null;
	if (body.type !== 'BlockStatement') return literal_keys(body);
	const returns: Node[] = [];
	returns_of(body, returns);
	const keys = new Set<string>();
	for (const r of returns) {
		if (!r.argument) continue;
		const own = literal_keys(r.argument as Node);
		if (!own) return null;
		for (const k of own) keys.add(k);
	}
	return keys;
}

function bound_names(n: Node | null, out: string[]): boolean {
	if (!n) return true;
	switch (n.type) {
		case 'Identifier':
			out.push(n.name as string);
			return true;
		case 'ObjectPattern':
			for (const p of n.properties as Node[])
				if (!bound_names((p.type === 'RestElement' ? p.argument : p.value) as Node, out))
					return false;
			return true;
		case 'ArrayPattern':
			return (n.elements as (Node | null)[]).every((e) => bound_names(e, out));
		case 'RestElement':
			return bound_names(n.argument as Node, out);
		case 'AssignmentPattern':
			return bound_names(n.left as Node, out);
		default:
			return false;
	}
}

const NAME_ONLY: ReadonlyMap<string, string> = new Map([
	['MemberExpression', 'property'],
	['Property', 'key'],
	['MethodDefinition', 'key'],
	['PropertyDefinition', 'key'],
	['AccessorProperty', 'key'],
	['ExportSpecifier', 'exported'],
	['ImportSpecifier', 'imported'],
	['LabeledStatement', 'label'],
	['BreakStatement', 'label'],
	['ContinueStatement', 'label'],
	['TSPropertySignature', 'key'],
	['TSMethodSignature', 'key'],
	['TSQualifiedName', 'right']
]);

function names_elsewhere(n: Node, name: string, own: ReadonlySet<Node>): boolean {
	if (n.type === 'Identifier') return n.name === name && !own.has(n);
	const name_only = NAME_ONLY.get(n.type);
	for (const [k, v] of Object.entries(n)) {
		if (k === 'parent' || !v || typeof v !== 'object') continue;
		if (k === name_only && !n.computed) continue;
		for (const c of (Array.isArray(v) ? v : [v]) as Node[])
			if (c && typeof c.type === 'string' && names_elsewhere(c, name, own)) return true;
	}
	return false;
}

function declared_names(decl: Node): string[] | null {
	if (decl.type === 'VariableDeclaration') {
		const out: string[] = [];
		for (const d of decl.declarations as Node[]) if (!bound_names(d.id as Node, out)) return null;
		return out;
	}
	const id = decl.id as Node | null | undefined;
	if (id?.type === 'Identifier') return [id.name as string];
	return null;
}

/**
 * The top-level keys a server load module's `load` can return (`+page.server.ts`,
 * `+layout.server.ts`), from its code: the union over every `return` of the exported function,
 * each an object literal whose keys are written out. Null when that cannot be proven: a spread, a
 * computed key, a returned variable or call, a `load` made by a call, bound by a pattern, imported,
 * or re-exported from another module, an `export *`, a returned `then` or `__proto__` key, a
 * module that names `eval` or `Function`, any export whose shape it does not know, or a `load`
 * named anywhere in the module but its declaration and its export (Kit calls `load.call(…)`, so a
 * write to it, a call that takes it, or any other use may change what that call returns). A
 * module that exports no `load` returns no keys.
 */
export function load_keys(code: string, id: string): ReadonlySet<string> | null {
	const r = parse_module(code, id);
	if (!r.ok || !r.program) return null;
	const program = r.program as Node;
	const body = program.body as Node[];
	const locals = new Map<string, Node | null>();
	const local = (name: string, value: Node | null) =>
		locals.set(name, locals.has(name) ? null : value);
	let load_local: string | null = null;
	const named = new Map<string, Node[]>();
	const name_at = (id: Node | null | undefined) => {
		if (id?.type !== 'Identifier') return;
		const at = named.get(id.name as string);
		if (at) at.push(id);
		else named.set(id.name as string, [id]);
	};
	for (const s of body) {
		if (s.type === 'ExportAllDeclaration') return null;
		if (s.type === 'ExportDefaultDeclaration') continue;
		const exported = s.type === 'ExportNamedDeclaration';
		const decl = exported ? (s.declaration as Node | null) : s;
		if (decl?.type === 'FunctionDeclaration' && decl.id) {
			local((decl.id as Node).name as string, decl);
			name_at(decl.id as Node);
		} else if (decl?.type === 'VariableDeclaration')
			for (const d of decl.declarations as Node[]) {
				name_at(d.id as Node);
				const names: string[] = [];
				const single = (d.id as Node).type === 'Identifier';
				if (!bound_names(d.id as Node, names)) return null;
				for (const name of names)
					local(name, single && decl.kind === 'const' ? unwrap(d.init as Node | null) : null);
			}
		else if (decl && !exported) {
			const names = declared_names(decl);
			for (const name of names ?? []) local(name, null);
		}
		if (!exported) continue;
		if (decl) {
			const names = declared_names(decl);
			if (names === null) return null;
			if (names.includes('load')) load_local = 'load';
		}
		for (const spec of (s.specifiers as Node[] | undefined) ?? []) {
			const name = spec.exported as Node;
			const as = name.type === 'Identifier' ? name.name : name.value;
			if (as !== 'load') continue;
			if (s.source) return null;
			const from = spec.local as Node;
			if (from.type !== 'Identifier') return null;
			load_local = from.name as string;
		}
		if (!s.source)
			for (const spec of (s.specifiers as Node[] | undefined) ?? []) name_at(spec.local as Node);
	}
	if (load_local === null) return new Set();
	const fn = locals.get(load_local);
	if (!fn) return null;
	if (runs_text(program)) return null;
	if (names_elsewhere(program, load_local, new Set(named.get(load_local)))) return null;
	return function_keys(fn);
}
