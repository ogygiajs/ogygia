// ── ogygia/no-wall-clock-budget ───────────────────────────────────────────

import type { Context, Node } from './shared.ts';

const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/;
/** The matchers that cap a value from above: a slow runner only ever makes elapsed time bigger. */
const UPPER: ReadonlySet<string> = new Set(['toBeLessThan', 'toBeLessThanOrEqual']);
const MESSAGE_WALL_CLOCK =
	'A test caps the real time something took, so a busy runner fails it while the code is fine (#2215, #2226, #2230, #2363). Count the work instead (calls, steps, timers asked for), use fake timers, or wait on the event itself. A lower bound (toBeGreaterThan) is fine: load only adds time.';

/** `performance.now()` or `Date.now()`. */
function is_clock_call(node: Node): boolean {
	if (node.type !== 'CallExpression') return false;
	const callee = node.callee as Node;
	if (callee.type !== 'MemberExpression') return false;
	const object = callee.object as { type: string; name?: string };
	const property = callee.property as { name?: string };
	return (
		object.type === 'Identifier' &&
		property.name === 'now' &&
		(object.name === 'performance' || object.name === 'Date')
	);
}

/** Every node under `node`, itself first. */
function* walk(node: unknown): Generator<Node> {
	if (!node || typeof node !== 'object') return;
	if (Array.isArray(node)) {
		for (const child of node) yield* walk(child);
		return;
	}
	const n = node as Node;
	if (typeof n.type !== 'string') return;
	yield n;
	for (const [key, value] of Object.entries(n))
		if (key !== 'parent' && value && typeof value === 'object') yield* walk(value);
}

/** The value `expect(...)` was given, when `node` is `expect(value).<matcher>(...)` with an upper-bound matcher. */
function capped_value(node: Node): Node | null {
	const callee = node.callee as Node;
	if (callee.type !== 'MemberExpression') return null;
	if (!UPPER.has((callee.property as { name?: string }).name ?? '')) return null;
	const target = callee.object as Node;
	if (target.type !== 'CallExpression') return null;
	const expect = target.callee as Node;
	const name =
		expect.type === 'Identifier'
			? (expect as { name?: string }).name
			: expect.type === 'MemberExpression'
				? ((expect.object as { name?: string }).name ?? '')
				: '';
	if (name !== 'expect') return null;
	return ((target.arguments as Node[])[0] as Node | undefined) ?? null;
}

export const no_wall_clock_budget = {
	meta: {
		type: 'problem',
		docs: { description: 'A test never caps the real time something took.' }
	},
	create(context: Context) {
		const file = (context.filename ?? context.getFilename?.() ?? '').replaceAll('\\', '/');
		if (!TEST_FILE.test(file)) return {};
		/** Names whose value was read from the clock: `const t0 = performance.now()`, `const ms = performance.now() - t0`. */
		const timed = new Set<string>();
		const capped: Node[] = [];
		return {
			VariableDeclarator(node: Node) {
				const id = node.id as { type: string; name?: string };
				if (id.type !== 'Identifier' || !id.name) return;
				for (const n of walk(node.init)) if (is_clock_call(n)) timed.add(id.name);
			},
			AssignmentExpression(node: Node) {
				const left = node.left as { type: string; name?: string };
				if (left.type !== 'Identifier' || !left.name) return;
				for (const n of walk(node.right)) if (is_clock_call(n)) timed.add(left.name);
			},
			CallExpression(node: Node) {
				if (capped_value(node)) capped.push(node);
			},
			'Program:exit'() {
				for (const node of capped) {
					const value = capped_value(node);
					for (const n of walk(value)) {
						const clock =
							is_clock_call(n) ||
							(n.type === 'Identifier' && timed.has((n as { name?: string }).name ?? ''));
						if (clock) {
							context.report({ node, message: MESSAGE_WALL_CLOCK });
							break;
						}
					}
				}
			}
		};
	}
};
