/**
 * `ogygia/no-built-code-digest` (#2201): a digest never reads the code the bundler hands back for a
 * module (`getModuleInfo(id).code`). An asset import compiles to a placeholder numbered in the order
 * files are emitted, and a warm build cache changes that order: the digest would change while the
 * files on disk do not. Hash the source file's bytes, or the one built part the output depends on.
 *
 * Read syntactically, per file: a `.code` of a module's info, in the same function as a digest (one
 * of the two may sit in a callback inside it). A module's info is what `getModuleInfo` returns, or a
 * value whose type names `ModuleInfo`, `getModuleInfo`, or a type of the file that holds `code`
 * beside the module's imports. A digest is a call named for one, or to a function of the file that
 * makes one. Not seen: code handed to another function or file before it is hashed. A site that must
 * says why on the line before: `// oxlint-disable-next-line ogygia/no-built-code-digest -- <why>`.
 */

import { in_source, type Context, type Node } from './shared.ts';

const MESSAGE_BUILT_CODE =
	"A digest over a module's built code changes with the build cache's warmth (asset placeholders are numbered in emit order): hash the source file's bytes instead.";

const DIGEST_RE = /(?:^|_)(?:hash|digest|fingerprint|checksum)(?:_|$)|^createHash$|^createHmac$/i;
const CORE_HASHES: ReadonlySet<string> = new Set(['id64', 'bucket32']);
const IMPORTS: ReadonlySet<string> = new Set([
	'importedIds',
	'dynamicallyImportedIds',
	'importers'
]);
const SKIPPED_KEYS: ReadonlySet<string> = new Set(['parent', 'loc', 'range', 'type']);
const WRAPPERS: ReadonlySet<string> = new Set([
	'ParenthesizedExpression',
	'TSAsExpression',
	'TSSatisfiesExpression',
	'TSNonNullExpression',
	'ChainExpression'
]);
const FUNCTIONS: ReadonlySet<string> = new Set([
	'FunctionDeclaration',
	'FunctionExpression',
	'ArrowFunctionExpression'
]);

/** A node, and the functions it sits in, outermost first. */
type Placed = { node: Node; within: readonly Node[] };

const name_of = (n: unknown): string | undefined => {
	const node = n as (Node & { name?: string; value?: unknown }) | null | undefined;
	if (node?.type === 'Identifier') return node.name;
	return node?.type === 'Literal' && typeof node.value === 'string' ? node.value : undefined;
};

/** The name a member is read by: `a.code`, `a['code']`; not `a[code]`. */
const member_name = (n: Node): string | undefined =>
	n.computed && (n.property as Node).type !== 'Literal' ? undefined : name_of(n.property);

function bare(e: unknown): Node | undefined {
	let n = e as Node | null | undefined;
	while (n && WRAPPERS.has(n.type)) n = n.expression as Node;
	return n ?? undefined;
}

function children(n: Node): Node[] {
	const out: Node[] = [];
	for (const key in n) {
		if (SKIPPED_KEYS.has(key)) continue;
		for (const v of Array.isArray(n[key]) ? n[key] : [n[key]])
			if (v && typeof (v as Node).type === 'string') out.push(v as Node);
	}
	return out;
}

const some = (n: Node, test: (n: Node) => boolean): boolean =>
	test(n) || children(n).some((c) => some(c, test));

/** What a call calls: the function's name, or the method's. */
function callee_name(call: Node): string | undefined {
	const callee = bare(call.callee);
	return callee?.type === 'MemberExpression' ? member_name(callee) : name_of(callee);
}

/** Do these two share a function: is the innermost one of either around the other too? */
function share_function(a: Placed, b: Placed): boolean {
	const [x, y] = [a.within.at(-1), b.within.at(-1)];
	return x !== undefined && y !== undefined && (a.within.includes(y) || b.within.includes(x));
}

class BuiltCodeDigests {
	/** The file's types that hold a module's code beside its imports. */
	readonly #info_types = new Set(['ModuleInfo', 'getModuleInfo']);
	/** Names declared with such a type, or given such a value: an info, or what returns one. */
	readonly #infos = new Map<string, Placed[]>();
	readonly #calls: Placed[] = [];
	readonly #reads: Placed[] = [];
	/** The file's functions by name, for the ones that make a digest themselves. */
	readonly #functions = new Map<Node, string>();

	constructor(program: Node) {
		this.#types(program);
		this.#declared(program, []);
		this.#uses(program, []);
	}

	found(): Node[] {
		const makers = new Set<string>();
		const digests = this.#calls.filter(({ node, within }) => {
			const name = callee_name(node) ?? '';
			if (!DIGEST_RE.test(name) && !CORE_HASHES.has(name)) return false;
			const maker = this.#functions.get(within.at(-1)!);
			if (maker !== undefined) makers.add(maker);
			return true;
		});
		for (const call of this.#calls)
			if (makers.has(name_of(bare(call.node.callee)) ?? '')) digests.push(call);
		return this.#reads.filter((r) => digests.some((d) => share_function(r, d))).map((r) => r.node);
	}

	#types(n: Node): void {
		if (n.type === 'TSInterfaceDeclaration' || n.type === 'TSTypeAliasDeclaration') {
			const held = new Set<string | undefined>();
			some(n, (m) => {
				if (m.type === 'TSPropertySignature') held.add(name_of(m.key));
				return false;
			});
			if (held.has('code') && [...IMPORTS].some((i) => held.has(i)))
				this.#info_types.add(name_of(n.id)!);
		}
		for (const c of children(n)) this.#types(c);
	}

	#typed(id: Node): boolean {
		const type = id.typeAnnotation as Node | null | undefined;
		return !!type && some(type, (t) => this.#info_types.has(name_of(t) ?? ''));
	}

	/** Is `e` a module's info: a call that returns one, or a name that holds one? */
	#is_info(e: unknown, within: readonly Node[]): boolean {
		const n = bare(e);
		if (!n) return false;
		if (n.type === 'LogicalExpression')
			return this.#is_info(n.left, within) || this.#is_info(n.right, within);
		if (n.type === 'CallExpression')
			return callee_name(n) === 'getModuleInfo' || this.#is_info(n.callee, within);
		const name = n.type === 'Identifier' ? name_of(n) : undefined;
		return (
			name !== undefined &&
			(this.#infos.get(name) ?? []).some((d) => d.within.every((f, i) => within[i] === f))
		);
	}

	#declared(n: Node, within: readonly Node[]): void {
		const inside = FUNCTIONS.has(n.type) ? [...within, n] : within;
		const declare = (id: Node, at: readonly Node[]): void => {
			const name = name_of(id)!;
			this.#infos.set(name, [...(this.#infos.get(name) ?? []), { node: id, within: at }]);
		};
		if (FUNCTIONS.has(n.type)) {
			for (const p of n.params as Node[])
				if (p.type === 'Identifier' && this.#typed(p)) declare(p, inside);
			const own = name_of(n.id) ?? name_of((n.parent as Node | undefined)?.id);
			if (own !== undefined) this.#functions.set(n, own);
		}
		if (n.type === 'VariableDeclarator') {
			const id = n.id as Node;
			if (id.type === 'Identifier' && (this.#typed(id) || this.#is_info(n.init, within)))
				declare(id, within);
		}
		for (const c of children(n)) this.#declared(c, inside);
	}

	#uses(n: Node, within: readonly Node[]): void {
		const inside = FUNCTIONS.has(n.type) ? [...within, n] : within;
		if (n.type === 'CallExpression') this.#calls.push({ node: n, within });
		if (
			n.type === 'MemberExpression' &&
			member_name(n) === 'code' &&
			this.#is_info(n.object, within)
		)
			this.#reads.push({ node: n, within });
		if (n.type === 'VariableDeclarator' && this.#is_info(n.init, within))
			for (const p of ((n.id as Node).properties ?? []) as Node[])
				if (name_of(p.key) === 'code') this.#reads.push({ node: p, within });
		for (const c of children(n)) this.#uses(c, inside);
	}
}

export const no_built_code_digest = {
	meta: {
		type: 'problem',
		docs: { description: "A digest never reads a module's built code." }
	},
	create(context: Context) {
		if (!in_source(context)) return {};
		return {
			Program(program: Node) {
				for (const node of new BuiltCodeDigests(program).found())
					context.report({ node, message: MESSAGE_BUILT_CODE });
			}
		};
	}
};
