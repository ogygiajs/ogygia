// A definition as data (`graph()`): what devtools draw, docs show, and the formal models read.
import { describe, expect, it } from 'vitest';
import { graph } from '../src/index.ts';
import { runDefinition } from '../src/testing.ts';

const hole = runDefinition<{ idle: {}; fetching: {}; answered: {}; failed: {}; gone: {} }>()({
	name: 'hole',
	initial: 'idle',
	steps: {
		idle: ['fetching', 'gone'],
		fetching: ['answered', 'failed', 'idle'],
		answered: ['fetching'],
		failed: ['fetching', 'gone'],
		gone: []
	},
	after: { fetching: { ms: 10_000, to: 'failed' }, failed: { ms: () => 500, to: 'fetching' } }
});

describe('graph()', () => {
	it('every state, its steps, whether it is final, and its own timeout', () => {
		expect(graph(hole)).toEqual({
			name: 'hole',
			initial: 'idle',
			states: [
				{ kind: 'idle', steps: ['fetching', 'gone'], final: false, after: null },
				{
					kind: 'fetching',
					steps: ['answered', 'failed', 'idle'],
					final: false,
					after: { to: 'failed', ms: 10_000 }
				},
				{ kind: 'answered', steps: ['fetching'], final: false, after: null },
				{
					kind: 'failed',
					steps: ['fetching', 'gone'],
					final: false,
					after: { to: 'fetching', ms: null }
				},
				{ kind: 'gone', steps: [], final: true, after: null }
			]
		});
	});
});
