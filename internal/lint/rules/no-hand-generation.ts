/**
 * `ogygia/no-hand-generation` (#2600): no generation counters or "is it still the same one" checks
 * by hand (AGENTS.md, State is explicit). A numeric `let` or field that the file increments with
 * `++`, captured into a variable and later compared with `===` to a captured copy, is that counter
 * written by hand: use `world()` stamps from `@ogygia/machine`, or `scope().task()` for work that
 * must not land late.
 *
 * Read syntactically (the linter has no types) and per file: only a value the file itself
 * increments with `++` counts, so a machine's `epoch` or a `world()` stamp compared with `mine` is
 * not reported. Expect false positives; a site that is truly not a generation says why on the line
 * before: `// oxlint-disable-next-line ogygia/no-hand-generation -- <reason>`.
 */

import { ALL_SOURCE, type Context, type Node } from './shared.ts';

const MESSAGE_GENERATION =
	'A hand-kept generation counter compared with a captured copy: use world() from @ogygia/machine (stamp() / fresh()) for facts that move on, or scope().task() for work that must not land late.';

const SKIPPED_KEYS: ReadonlySet<string> = new Set(['parent', 'loc', 'range', 'type']);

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

function children(n: Node): Node[] {
	const out: Node[] = [];
	for (const key in n) {
		if (SKIPPED_KEYS.has(key)) continue;
		const v = n[key];
		if (Array.isArray(v)) {
			for (const x of v) if (x && typeof (x as Node).type === 'string') out.push(x as Node);
		} else if (v && typeof (v as Node).type === 'string') out.push(v as Node);
	}
	return out;
}

/** A stable key for a simple assignment target: a name (`gen`), or a member path (`this.#gen`). */
function target_key(node: Node | null | undefined): string | null {
	const e = bare(node);
	if (!e) return null;
	switch (e.type) {
		case 'Identifier':
			return (e as { name: string }).name;
		case 'ThisExpression':
			return 'this';
		case 'PrivateIdentifier':
			return `#${(e as { name: string }).name}`;
		case 'MemberExpression': {
			if (e.computed) return null;
			const object = target_key(e.object as Node);
			const property =
				(e.property as Node).type === 'PrivateIdentifier'
					? `#${(e.property as Node as { name: string }).name}`
					: name_of(e.property);
			return object && property ? `${object}.${property}` : null;
		}
		default:
			return null;
	}
}

function is_number(e: Node | null | undefined): boolean {
	const n = bare(e);
	if (!n) return false;
	if (n.type === 'Literal') return typeof (n as { value?: unknown }).value === 'number';
	if (n.type === 'UnaryExpression')
		return (
			((n as { operator?: string }).operator === '-' ||
				(n as { operator?: string }).operator === '+') &&
			is_number(n.argument as Node)
		);
	return false;
}

function has_number_type(d: Node): boolean {
	const annotation = (d.id as { typeAnnotation?: { typeAnnotation?: Node } } | undefined)
		?.typeAnnotation?.typeAnnotation;
	if (!annotation) return false;
	if (annotation.type === 'TSNumberKeyword') return true;
	return false;
}

function is_numeric_let(decl: Node, d: Node): boolean {
	if (decl.kind !== 'let') return false;
	if (d.id.type !== 'Identifier') return false;
	return is_number(d.init as Node | null) || has_number_type(d);
}

const range_start = (n: Node): number => ((n as { range?: [number, number] }).range ?? [0, 0])[0];
const range_end = (n: Node): number => ((n as { range?: [number, number] }).range ?? [0, 0])[1];

type Capture = { name: string; at: number };

/** The captures of each counter, updates that move it, and the comparisons that read them. */
function analyze(program: Node): Node[] {
	const numeric_lets = new Set<string>();
	const updated = new Map<string, number>();
	const captures = new Map<string, Capture[]>();
	const raw: Array<{ node: Node; target: string; name: string }> = [];

	const visit = (n: Node): void => {
		if (n.type === 'VariableDeclaration') {
			for (const d of n.declarations as Node[]) {
				if (is_numeric_let(n, d)) numeric_lets.add((d.id as { name: string }).name);
				const cap = name_of(d.id);
				const key = cap ? target_key(d.init as Node | null) : null;
				if (cap && key) {
					const list = captures.get(key) ?? [];
					list.push({ name: cap, at: range_start(n) });
					captures.set(key, list);
				}
			}
		} else if (n.type === 'UpdateExpression' && (n as { operator?: string }).operator === '++') {
			const key = target_key(n.argument as Node);
			if (key) updated.set(key, Math.max(updated.get(key) ?? 0, range_end(n)));
		} else if (n.type === 'BinaryExpression') {
			const op = (n as { operator?: string }).operator;
			if (op === '===' || op === '!==') {
				const left = n.left as Node;
				const right = n.right as Node;
				const lk = target_key(left);
				const rk = target_key(right);
				if (lk && right.type === 'Identifier')
					raw.push({ node: n, target: lk, name: (right as { name: string }).name });
				else if (rk && left.type === 'Identifier')
					raw.push({ node: n, target: rk, name: (left as { name: string }).name });
			}
		}
		for (const c of children(n)) visit(c);
	};
	visit(program);
	const out: Node[] = [];
	for (const { node, target, name } of raw) {
		if (!updated.has(target)) continue;
		if (!numeric_lets.has(target) && !is_field_target(target)) continue;
		const cap = (captures.get(target) ?? []).find(
			(c) => c.name === name && c.at < range_start(node)
		);
		if (cap) out.push(node);
	}
	return out;
}

function is_field_target(key: string): boolean {
	return key.includes('.');
}

export const no_hand_generation = {
	meta: {
		type: 'suggestion',
		docs: {
			description:
				'Generation counters and "is it still the same one" checks use world() / scope().task(), not hand-kept counters.'
		}
	},
	create(context: Context) {
		const file = (context.filename ?? context.getFilename?.() ?? '').replaceAll('\\', '/');
		if (!ALL_SOURCE.test(file)) return {};
		return {
			Program(program: Node) {
				for (const node of analyze(program)) context.report({ node, message: MESSAGE_GENERATION });
			}
		};
	}
};
