import type { ESTree } from 'vite';

/** A module that awaits at its top level, and an import cycle above it: its modules in import
 *  order, the first again at the end. */
export interface AwaitCycle {
	module: string;
	cycle: readonly string[];
}

type Node = { type: string };
const FUNCTION_TYPES: ReadonlySet<string> = new Set([
	'FunctionDeclaration',
	'FunctionExpression',
	'ArrowFunctionExpression',
	'StaticBlock'
]);

/** A module as strictExecutionOrder renders it: the name of its init function, and what its body
 *  awaits, each the name of a function it calls with no arguments (`await init_db()`) or null. */
export interface RenderedInit {
	name: string | null;
	awaits: readonly (string | null)[];
}

/**
 * The module `program` as strictExecutionOrder renders it: its body sits in an async function
 * passed to Rolldown's init helper, in its init function (`function init_db() { return (init_db =
 * __esmMin(async () => { … }))(); }`, or `var init_db = __esmMin(async () => { … })`), so its
 * top-level awaits are the `await`s, `for await`s and `await using`s of that function's body
 * outside every function in it. A top-level await in a branch the build drops (`if (DEV)`) is gone
 * by then; an `await init_x()` awaits a module it imports. A module the build did not make async
 * has no such function.
 */
export function rendered_init(program: ESTree.Program): RenderedInit {
	for (const statement of program.body as unknown as (Node & Record<string, unknown>)[]) {
		const init = init_body(statement);
		if (init === null) continue;
		const found: (string | null)[] = [];
		const stack: unknown[] = [init.body];
		while (stack.length > 0) {
			const value = stack.pop();
			if (Array.isArray(value)) {
				stack.push(...value);
				continue;
			}
			if (typeof value !== 'object' || value === null) continue;
			const node = value as Node & Record<string, unknown>;
			if (typeof node.type !== 'string' || FUNCTION_TYPES.has(node.type)) continue;
			if (awaits(node)) found.push(awaited(node));
			for (const key in node) if (key !== 'type') stack.push(node[key]);
		}
		return { name: init.name, awaits: found };
	}
	return { name: null, awaits: [] };
}

/** The name and the async body of the init function `statement` is, or null. */
function init_body(
	statement: Node & Record<string, unknown>
): { name: string; body: unknown } | null {
	if (statement.type === 'FunctionDeclaration') {
		const name = identifier(statement.id);
		const body = (statement.body as { body?: (Node & { argument?: unknown })[] } | null)?.body;
		if (name === null || body?.length !== 1 || body[0]!.type !== 'ReturnStatement') return null;
		const call = unparen(body[0]!.argument) as (Node & { callee?: unknown }) | null;
		if (call?.type !== 'CallExpression') return null;
		const assign = unparen(call.callee) as (Node & { left?: unknown; right?: unknown }) | null;
		if (assign?.type !== 'AssignmentExpression' || identifier(assign.left) !== name) return null;
		const fn = async_arg(assign.right);
		return fn === null ? null : { name, body: fn };
	}
	if (statement.type !== 'VariableDeclaration') return null;
	for (const d of statement.declarations as { id: unknown; init: unknown }[]) {
		const name = identifier(d.id);
		const fn = async_arg(d.init);
		if (name !== null && fn !== null) return { name, body: fn };
	}
	return null;
}

/** The body of the async function the call `node` takes as an argument, or null. */
function async_arg(node: unknown): unknown {
	const call = unparen(node) as (Node & { arguments?: unknown[] }) | null;
	if (call?.type !== 'CallExpression') return null;
	for (const a of call.arguments ?? []) {
		const fn = unparen(a) as (Node & { async?: boolean; body?: unknown }) | null;
		if (fn?.async === true && FUNCTION_TYPES.has(fn.type)) return fn.body;
	}
	return null;
}

function unparen(node: unknown): unknown {
	let n = node as (Node & { expression?: unknown }) | null;
	while (n?.type === 'ParenthesizedExpression') n = n.expression as typeof n;
	return n;
}

function awaits(node: Node & Record<string, unknown>): boolean {
	return (
		node.type === 'AwaitExpression' ||
		(node.type === 'ForOfStatement' && node.await === true) ||
		(node.type === 'VariableDeclaration' && node.kind === 'await using')
	);
}

function awaited(node: Node & Record<string, unknown>): string | null {
	if (node.type !== 'AwaitExpression') return null;
	const call = node.argument as (Node & { callee?: unknown; arguments?: unknown[] }) | null;
	if (call?.type !== 'CallExpression' || call.arguments?.length !== 0) return null;
	return identifier(call.callee);
}

function identifier(node: unknown): string | null {
	const n = node as { type?: string; name?: string } | null;
	return n?.type === 'Identifier' && typeof n.name === 'string' ? n.name : null;
}

/**
 * The first module (by id) that awaits at its top level (`awaits`) at or below a static import cycle
 * of `graph` (each module and the modules it imports statically), with that cycle, or null. A cycle
 * is two or more modules that import each other, or one that imports itself. `awaits` is asked only
 * for the modules at or below a cycle.
 */
export function await_cycle(
	graph: ReadonlyMap<string, readonly string[]>,
	awaits: (id: string) => boolean
): AwaitCycle | null {
	const component = components(graph);
	const cyclic = (id: string) => {
		const c = component.get(id);
		return c !== undefined && (c.size > 1 || (graph.get(id) ?? []).includes(id));
	};
	const below = new Set<string>();
	const queue = [...graph.keys()].filter(cyclic);
	for (const id of queue) below.add(id);
	for (let i = 0; i < queue.length; i++)
		for (const next of graph.get(queue[i]!) ?? [])
			if (graph.has(next) && !below.has(next)) {
				below.add(next);
				queue.push(next);
			}
	const module = [...below].sort().find(awaits);
	if (module === undefined) return null;
	const top = nearest(graph, module, cyclic);
	return { module, cycle: around(graph, top, component.get(top)!) };
}

/** Each module's strongly connected component of `graph` (Tarjan's, without recursion). */
function components(graph: ReadonlyMap<string, readonly string[]>): Map<string, Set<string>> {
	const index = new Map<string, number>();
	const low = new Map<string, number>();
	const on_stack = new Set<string>();
	const stack: string[] = [];
	const out = new Map<string, Set<string>>();
	let counter = 0;
	for (const root of graph.keys()) {
		if (index.has(root)) continue;
		const frames: { id: string; next: number }[] = [{ id: root, next: 0 }];
		index.set(root, counter);
		low.set(root, counter++);
		stack.push(root);
		on_stack.add(root);
		while (frames.length > 0) {
			const frame = frames[frames.length - 1]!;
			const edges = graph.get(frame.id) ?? [];
			if (frame.next < edges.length) {
				const to = edges[frame.next++]!;
				if (!graph.has(to)) continue;
				if (!index.has(to)) {
					index.set(to, counter);
					low.set(to, counter++);
					stack.push(to);
					on_stack.add(to);
					frames.push({ id: to, next: 0 });
				} else if (on_stack.has(to))
					low.set(frame.id, Math.min(low.get(frame.id)!, index.get(to)!));
				continue;
			}
			frames.pop();
			const parent = frames[frames.length - 1];
			if (parent) low.set(parent.id, Math.min(low.get(parent.id)!, low.get(frame.id)!));
			if (low.get(frame.id) !== index.get(frame.id)) continue;
			const members = new Set<string>();
			let member: string;
			do {
				member = stack.pop()!;
				on_stack.delete(member);
				members.add(member);
				out.set(member, members);
			} while (member !== frame.id);
		}
	}
	return out;
}

/** The module in a cycle nearest above `id` (`id` itself when it is in one): a breadth-first walk
 *  up its importers, each step's importers in id order. */
function nearest(
	graph: ReadonlyMap<string, readonly string[]>,
	id: string,
	cyclic: (id: string) => boolean
): string {
	const importers = new Map<string, string[]>();
	for (const [from, edges] of graph)
		for (const to of edges) {
			const list = importers.get(to);
			if (list) list.push(from);
			else importers.set(to, [from]);
		}
	const seen = new Set([id]);
	const queue = [id];
	for (let i = 0; i < queue.length; i++) {
		const at = queue[i]!;
		if (cyclic(at)) return at;
		for (const from of (importers.get(at) ?? []).sort())
			if (!seen.has(from)) {
				seen.add(from);
				queue.push(from);
			}
	}
	return id;
}

/** The shortest import path from `id` back to itself inside its component `members`, each step's
 *  imports in id order. */
function around(
	graph: ReadonlyMap<string, readonly string[]>,
	id: string,
	members: ReadonlySet<string>
): string[] {
	const from = new Map<string, string>();
	const queue = [id];
	for (let i = 0; i < queue.length; i++) {
		const at = queue[i]!;
		for (const to of [...(graph.get(at) ?? [])].sort()) {
			if (!members.has(to)) continue;
			if (to === id) {
				const path: string[] = [];
				for (let step = at; step !== id; step = from.get(step)!) path.unshift(step);
				return [id, ...path, id];
			}
			if (!from.has(to)) {
				from.set(to, at);
				queue.push(to);
			}
		}
	}
	return [id, id];
}
