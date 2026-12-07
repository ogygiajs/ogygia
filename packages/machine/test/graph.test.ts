// A definition as data (`graph()`), and the paths that between them take every step (`paths()`):
// what devtools draw, docs show, and a test drives a machine down.
import { describe, expect, it } from 'vitest';
import { machine } from '../src/index.ts';

const hole = machine<{ idle: {}; fetching: {}; answered: {}; failed: {}; gone: {} }>()({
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
		expect(hole.graph()).toEqual({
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

describe('paths()', () => {
	it('one path per step, each the shortest that reaches its state and takes it', () => {
		expect(hole.paths()).toEqual([
			['idle', 'fetching'],
			['idle', 'gone'],
			['idle', 'fetching', 'answered'],
			['idle', 'fetching', 'failed'],
			['idle', 'fetching', 'idle'],
			['idle', 'fetching', 'answered', 'fetching'],
			['idle', 'fetching', 'failed', 'fetching'],
			['idle', 'fetching', 'failed', 'gone']
		]);
	});
});
