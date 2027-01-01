import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MODELS } from '../src/models.ts';
import {
	MODULES,
	check_models,
	small,
	busy_is,
	step_that_changes_nothing,
	EVERY_WAY,
	model,
	edited,
	ways_run
} from './run-support.ts';

describe('pnpm formal', () => {
	it('checks the runner over a model for every way any model is run', () => {
		const covered = new Set(EVERY_WAY.flatMap(ways_run));
		assert.deepEqual([...covered].sort(), [...new Set(MODELS.flatMap(ways_run))].sort());
		assert.ok(EVERY_WAY.length > 1, 'one model cannot run every way');
	});

	for (const m of EVERY_WAY) {
		it(`gives the same verdicts and traces for ${m.name} with a step that changes nothing`, () => {
			const clean = check_models([small(m)], MODULES);
			assert.ok(clean.traces.size > 0, `${m.name}: no planted bug caught at these sizes`);
			const out = check_models([small(m)], edited(m.name, step_that_changes_nothing));
			assert.deepEqual(out.failures, clean.failures);
			assert.deepEqual([...out.traces.keys()], [...clean.traces.keys()]);
			for (const b of m.bugs) {
				if (m.liveness.includes(b.breaks)) continue;
				const file = `${m.name}.${b.name}.txt`;
				assert.equal(out.traces.get(file), clean.traces.get(file), file);
			}
		});
	}

	for (const m of MODELS) {
		if (m.owes_nothing === undefined) {
			it(`fails ${m.name} when nothing is ever busy, though owed steps are taken`, () => {
				const out = check_models([small(m)], edited(m.name, busy_is('FALSE')));
				assert.match(
					out.failures[0] ?? '',
					new RegExp(`^${m.name}: the design does not hold: invariant(-init)? BusyWhileOwed`)
				);
			});
		}
	}

	/** Lock, with `added` as one more line of its `Init`. */
	const lock_init = (added: string) =>
		edited('Lock', (text) => text.replace(/^ {4}\/\\ aborted = \{\}$/m, `$&\n    /\\ ${added}`));

	it('fails a design whose Init is empty only when no bug is planted, and says so', () => {
		const out = check_models([model('Lock')], lock_init('Bugs # {}'));
		assert.deepEqual(out.failures, [
			'Lock: Lock.tla reads Bugs: only Planted.tla reads which bugs a run plants; a design asks Bug("name") of one of its planted bugs'
		]);
	});

	it('fails a bug planted in Init that leaves its run no state, and says so', () => {
		const out = check_models([model('Lock')], lock_init('~Bug("lifo")'));
		assert.deepEqual(out.failures, [
			'Lock: planted bug lifo leaves the design no state to start from (0 states): its run checks nothing'
		]);
	});

	it('runs a design that reads Bug in Init where it changes no initial state', () => {
		const out = check_models([model('Lock')], lock_init('Bug("lifo") \\/ TRUE'));
		assert.deepEqual(out.failures, []);
	});

	/** Lock, with its `Init` line `asks = 0` made `asks \in IF <gate> THEN {0, 1} ELSE {0}`. */
	const lock_asks_from = (gate: string, before = '') =>
		edited('Lock', (text) =>
			text
				.replace(/^Init ==$/m, `${before}Init ==`)
				.replace(/^ {4}\/\\ asks = 0$/m, `    /\\ asks \\in IF ${gate} THEN {0, 1} ELSE {0}`)
		);

	const STARTS_ELSEWHERE =
		"Lock: planted bug lifo starts from a state the design with no bug planted never starts from (invariant-init StartsAsTheDesign): each planted run starts from the design's own initial states";

	it('fails a bug planted in Init through a definition, and says so', () => {
		const out = check_models([model('Lock')], lock_asks_from('Gate', 'Gate == Bug("lifo")\n\n'));
		assert.deepEqual(out.failures, [STARTS_ELSEWHERE]);
	});

	it('fails a bug planted in Init after a comment at the start of a line, and says so', () => {
		const out = check_models(
			[model('Lock')],
			edited('Lock', (text) =>
				text.replace(
					/^ {4}\/\\ asks = 0$/m,
					'\\* the asks a run starts with\n    /\\ asks \\in IF Bug("lifo") THEN {0, 1} ELSE {0}'
				)
			)
		);
		assert.deepEqual(out.failures, [STARTS_ELSEWHERE]);
	});

	it('fails a design that passes Bug to another operator, and says so', () => {
		const out = check_models(
			[model('Lock')],
			lock_asks_from('Apply(Bug, "lifo")', 'Apply(F(_), v) == F(v)\n\n')
		);
		assert.deepEqual(out.failures, [
			'Lock: Lock.tla reads Bug other than as Bug("name") (Bug,): a design asks Bug("name") of one of its planted bugs, by name'
		]);
	});

	it('fails a design that asks Bug of anything but a bug by name, and says so', () => {
		const out = check_models(
			[model('Lock')],
			edited('Lock', (text) => text.replace('Bug("lifo")', 'Bug(o)'))
		);
		assert.deepEqual(out.failures, [
			'Lock: Lock.tla reads Bug other than as Bug("name") (Bug(o)): a design asks Bug("name") of one of its planted bugs, by name'
		]);
	});

	it('fails a design whose run with no bug planted finds no state, and says so', () => {
		const out = check_models([model('Lock')], lock_init('FALSE'));
		assert.equal(
			out.failures[0],
			'Lock: with no bug planted, the design has no state to start from (0 states): its run checks nothing'
		);
	});
});
