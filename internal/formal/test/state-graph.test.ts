import assert from 'node:assert/strict';
import { it } from 'node:test';
import type { Checked } from '../src/checker.ts';
import { state_graph } from '../src/graph.ts';

const overflow = (): Checked => ({
	result: {
		status: 'error',
		message:
			'Stack overflow while evaluating the specification (recursion too deep). Re-run with a larger stack.',
		generated: 0,
		distinct: 0,
		queue: 0,
		depth: 0
	},
	vars: [],
	ms: 0
});

it('state_graph names the model and constants when everystate traps on stack overflow', () => {
	const constants = { Parts: '{"p1", "p2", "p3"}' };
	assert.throws(
		() => state_graph('Whole', constants, [], overflow),
		(error: unknown) => {
			assert.ok(error instanceof Error);
			assert.match(error.message, /Whole/);
			assert.match(error.message, /Parts = \{"p1", "p2", "p3"\}/);
			assert.match(error.message, /stack/i);
			assert.match(error.message, /(lower|smaller|reduce)/i);
			return true;
		}
	);
});

it('state_graph names the model and reason when everystate fails for another reason', () => {
	const failed = (): Checked => ({
		result: {
			status: 'error',
			message: 'a broken module',
			generated: 0,
			distinct: 0,
			queue: 0,
			depth: 0
		},
		vars: [],
		ms: 0
	});
	assert.throws(
		() => state_graph('Whole', { Parts: '{"p1", "p2"}' }, [], failed),
		/formal: the graph of Whole could not be drawn: a broken module/
	);
});
