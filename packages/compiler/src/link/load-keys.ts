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
	if (!FUNCTION_TYPES.has(fn.type)) return null;
	const body = fn.body as Node;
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

/**
 * The top-level keys a server load module's `load` can return (`+page.server.ts`,
 * `+layout.server.ts`), from its code: the union over every `return` of the exported function,
 * each an object literal whose keys are written out. Null when that cannot be proven (a spread, a
 * computed key, a returned variable or call, a `load` made by a call or re-exported from another
 * module, an `export *`). A module with no `load` returns no keys.
 */
export function load_keys(code: string, id: string): ReadonlySet<string> | null {
	const r = parse_module(code, id);
	if (!r.ok || !r.program) return null;
	const body = (r.program as Node).body as Node[];
	const locals = new Map<string, Node | null>();
	let exported: string | null = null;
	let found: Node | null = null;
	let found_any = false;
	for (const s of body) {
		const decl = s.type === 'ExportNamedDeclaration' ? (s.declaration as Node | null) : s;
		if (s.type === 'ExportAllDeclaration') return null;
		if (decl?.type === 'FunctionDeclaration' && decl.id)
			locals.set((decl.id as Node).name as string, decl);
		if (decl?.type === 'VariableDeclaration')
			for (const d of decl.declarations as Node[])
				if ((d.id as Node).type === 'Identifier')
					locals.set(
						(d.id as Node).name as string,
						decl.kind === 'const' ? unwrap(d.init as Node | null) : null
					);
		if (s.type !== 'ExportNamedDeclaration') continue;
		if (decl && locals.has('load') && s.declaration) {
			const names =
				decl.type === 'VariableDeclaration'
					? (decl.declarations as Node[]).map((d) => (d.id as Node).name)
					: [(decl.id as Node | null)?.name];
			if (names.includes('load')) {
				found_any = true;
				found = locals.get('load') ?? null;
			}
		}
		for (const spec of (s.specifiers as Node[] | undefined) ?? []) {
			const name = spec.exported as Node;
			const as = name.type === 'Identifier' ? name.name : name.value;
			if (as !== 'load') continue;
			if (s.source) return null;
			found_any = true;
			exported = (spec.local as Node).name as string;
		}
	}
	if (exported !== null) found = locals.get(exported) ?? null;
	if (!found_any) return new Set();
	return found ? function_keys(found) : null;
}
