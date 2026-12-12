import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MODULES, check_models, small, busy_is, model, edited, HALVES } from './run-support.ts';

describe('pnpm formal', () => {
	for (const m of HALVES[1]) {
		if (m.owes_nothing === undefined) {
			it(`fails ${m.name} when everything is always busy`, () => {
				const out = check_models([small(m)], edited(m.name, busy_is('TRUE')));
				assert.match(out.failures[0] ?? '', new RegExp(`^${m.name}: the design does not hold`));
			});
		}
	}

	it('fails a Mailbox whose Busy is copied from the guards of what each handler is owed', () => {
		const out = check_models(
			[model('Mailbox')],
			edited('Mailbox', busy_is('pc[h] \\in {"running", "waiting", "settled"}'))
		);
		assert.match(out.failures[0] ?? '', /^Mailbox: the design does not hold/);
	});

	it('fails fair_only_on that names all of Owers, and says so', () => {
		const queue = model('Queue');
		const out = check_models([{ ...queue, fair_only_on: { TimedWaiterServed: 'Owers' } }], MODULES);
		assert.ok(
			out.failures.includes(
				"Queue: fair_only_on gives TimedWaiterServed fairness on Owers, which is all of Owers: its run checks nothing the design's own run does not; name a part of Owers"
			),
			out.failures.join('\n')
		);
	});

	it('fails a model whose every planted progress bug also breaks a safety property', () => {
		const queue = model('Queue');
		const out = check_models(
			[
				{
					...queue,
					bugs: queue.bugs.filter(
						(b) => b.name !== 'release_refused_while_waited' && b.name !== 'timer_never_fires'
					)
				}
			],
			MODULES
		);
		assert.ok(
			out.failures.some((f) => /^Queue: no planted bug .* passes every safety check/.test(f)),
			out.failures.join('\n')
		);
	});

	it('fails a model none of whose planted bugs leaves it stuck or breaks a liveness property', () => {
		const lock = model('Lock');
		const progress = new Set(['deadlock', ...lock.liveness]);
		const out = check_models(
			[{ ...lock, bugs: lock.bugs.filter((b) => !progress.has(b.breaks)) }],
			MODULES
		);
		assert.ok(
			out.failures.some((f) => f.startsWith('Lock: no planted bug leaves it stuck')),
			out.failures.join('\n')
		);
	});
});
