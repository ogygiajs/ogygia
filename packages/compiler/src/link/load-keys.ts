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

/** Keys of a returned literal that change what Kit gets: Kit awaits the result (a `then` makes it
 *  a promise), and `__proto__` sets the prototype instead of a key. */
const NOT_DATA_KEYS: readonly string[] = ['then', '__proto__'];

/** Names that run code made from text: a direct `eval` can reassign `load`. */
const RUNS_TEXT: ReadonlySet<string> = new Set(['eval', 'Function']);

function runs_text(n: Node): boolean {
	if (n.type === 'Identifier' && RUNS_TEXT.has(n.name as string)) return true;
	if (
		n.type === 'MemberExpression' &&
		!n.computed &&
		RUNS_TEXT.has(((n.property as Node).name as string) ?? '')
	)
		return true;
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
	for (const k of NOT_DATA_KEYS) if (keys.has(k)) return null;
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

function assigned_names(program: Node): Set<string> | null {
	const out: string[] = [];
	let known = true;
	const target = (t: Node | null) => {
		const at = unwrap(t);
		if (!at) return;
		if (at.type === 'MemberExpression') return;
		if (at.type === 'ObjectPattern') {
			for (const p of at.properties as Node[])
				target((p.type === 'RestElement' ? p.argument : p.value) as Node);
			return;
		}
		if (at.type === 'ArrayPattern') {
			for (const e of at.elements as (Node | null)[]) target(e);
			return;
		}
		if (at.type === 'AssignmentPattern') return target(at.left as Node);
		if (at.type === 'RestElement') return target(at.argument as Node);
		if (at.type === 'Identifier') out.push(at.name as string);
		else known = false;
	};
	const walk = (n: Node) => {
		if (n.type === 'AssignmentExpression') target(n.left as Node);
		else if (n.type === 'UpdateExpression') target(n.argument as Node);
		else if (
			(n.type === 'ForInStatement' || n.type === 'ForOfStatement') &&
			(n.left as Node).type !== 'VariableDeclaration'
		)
			target(n.left as Node);
		for (const [k, v] of Object.entries(n)) {
			if (k === 'parent' || !v || typeof v !== 'object') continue;
			for (const c of (Array.isArray(v) ? v : [v]) as Node[])
				if (c && typeof c.type === 'string') walk(c);
		}
	};
	walk(program);
	return known ? new Set(out) : null;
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
 * re-exported from another module or written to anywhere in the module, an `export *`, a
 * returned `then` or `__proto__` key, a module that names `eval` or `Function`, or any export whose
 * shape it does not know. A module that exports no `load` returns no keys.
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
	for (const s of body) {
		if (s.type === 'ExportAllDeclaration') return null;
		if (s.type === 'ExportDefaultDeclaration') continue;
		const exported = s.type === 'ExportNamedDeclaration';
		const decl = exported ? (s.declaration as Node | null) : s;
		if (decl?.type === 'FunctionDeclaration' && decl.id)
			local((decl.id as Node).name as string, decl);
		else if (decl?.type === 'VariableDeclaration')
			for (const d of decl.declarations as Node[]) {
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
	}
	if (load_local === null) return new Set();
	const fn = locals.get(load_local);
	if (!fn) return null;
	if (runs_text(program)) return null;
	const assigned = assigned_names(program);
	if (assigned === null || assigned.has(load_local)) return null;
	return function_keys(fn);
}
