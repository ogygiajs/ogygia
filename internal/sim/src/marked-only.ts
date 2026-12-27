/**
 * Code that runs only while an anumana `bug('…')` mark is on. The build strips each mark to `false`
 * (`strip()`, anumana/build), so a branch a mark guards, and a module function only such branches
 * call, never ships: the failure-site scan (./failures.ts) and the measurement gate
 * (internal/heisenbench) both leave it out.
 */
import { parseSync } from 'rolldown/utils';

export type Node = Record<string, unknown> & { type: string; start: number; end: number };

// @why the build strips each anumana bug('x') to false, so code that runs only while a mark is on never ships: it is no failure site and no function the measurement gate lists (tests: internal/sim/test/failures.test.ts › code that runs only while an anumana mark is on is no site, and the sites after it keep their ids; internal/heisenbench/test/unmeasured.test.ts › a function only a bug() mark runs is no function of the gate: it ships nowhere, so it is never new and unmeasured)
export function marked_only(program: Node): Set<Node> {
	const dead = new Set<Node>();
	const body = (program.body ?? []) as Node[];
	const marks = body.some(
		(n) =>
			n.type === 'ImportDeclaration' &&
			(n.source as Node & { value: string }).value === 'anumana/code' &&
			((n.specifiers ?? []) as Node[]).some(
				(sp) => (sp.local as Node & { name: string }).name === 'bug'
			)
	);
	if (!marks) return dead;
	const value = (e: Node | null | undefined): boolean | null => {
		if (!e) return null;
		if (e.type === 'ParenthesizedExpression') return value(e.expression as Node);
		if (e.type === 'CallExpression')
			return (e.callee as Node & { name?: string }).name === 'bug' ? false : null;
		if (e.type === 'UnaryExpression' && e.operator === '!') {
			const v = value(e.argument as Node);
			return v === null ? null : !v;
		}
		if (e.type === 'LogicalExpression') {
			const l = value(e.left as Node);
			const r = value(e.right as Node);
			if (e.operator === '&&') {
				if (l === false || r === false) return false;
				if (l === true && r === true) return true;
			}
			if (e.operator === '||') {
				if (l === true || r === true) return true;
				if (l === false && r === false) return false;
			}
		}
		return null;
	};
	const kill = (n: unknown): void => {
		if (n && typeof n === 'object' && 'type' in n) dead.add(n as Node);
	};
	const names: Array<{ name: string; node: Node }> = [];
	const refs: Array<{ name: string; at: number }> = [];
	const walk = (node: Node, parent: Node | null): void => {
		if (node.type === 'IfStatement' || node.type === 'ConditionalExpression') {
			const v = value(node.test as Node);
			if (v === false) kill(node.consequent);
			if (v === true) kill(node.alternate);
		} else if (node.type === 'LogicalExpression') {
			const v = value(node.left as Node);
			if ((node.operator === '&&' && v === false) || (node.operator === '||' && v === true))
				kill(node.right);
		}
		if (node.type === 'FunctionDeclaration' && parent === program && node.id)
			names.push({ name: (node.id as Node & { name: string }).name, node });
		if (
			node.type === 'Identifier' &&
			!(parent?.type === 'FunctionDeclaration' && parent.id === node)
		)
			refs.push({ name: (node as Node & { name: string }).name, at: node.start });
		for (const key in node) {
			if (key === 'type' || key === 'start' || key === 'end') continue;
			const v = node[key];
			if (Array.isArray(v)) {
				for (const c of v) if (c && typeof c === 'object' && 'type' in c) walk(c as Node, node);
			} else if (v && typeof v === 'object' && 'type' in v) walk(v as Node, node);
		}
	};
	walk(program, null);
	const in_dead = (at: number): boolean => [...dead].some((d) => d.start <= at && at < d.end);
	for (const { name, node } of names) {
		const used = refs.filter((r) => r.name === name && !(node.start <= r.at && r.at < node.end));
		if (used.length > 0 && used.every((r) => in_dead(r.at))) dead.add(node);
	}
	return dead;
}

/** The spans `[start, end)` of `source`'s code that runs only while a mark is on; none for a file
 *  that imports no `bug`. */
export function marked_spans(file: string, source: string): { start: number; end: number }[] {
	if (!source.includes('anumana/code')) return [];
	const { program } = parseSync(file, source);
	return [...marked_only(program as unknown as Node)].map((n) => ({ start: n.start, end: n.end }));
}
