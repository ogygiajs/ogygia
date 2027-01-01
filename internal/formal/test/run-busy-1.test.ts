import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { dedent } from '../../../packages/core/src/contract/dedent.ts';
import { check_models, small, busy_is, model, edited, HALVES } from './run-support.ts';

describe('pnpm formal', () => {
	for (const m of HALVES[0]) {
		if (m.owes_nothing === undefined) {
			it(`fails ${m.name} when everything is always busy`, () => {
				const out = check_models([small(m)], edited(m.name, busy_is('TRUE')));
				assert.match(out.failures[0] ?? '', new RegExp(`^${m.name}: the design does not hold`));
			});
		}
	}

	it('fails Scope when a close inside a close stands still instead of returning', () => {
		const out = check_models(
			[model('Scope')],
			edited('Scope', (text) =>
				text.replace(/^CloseReturns ==$/m, 'Returning ==').replace(
					/^App ==$/m,
					dedent`
						CloseReturns ==
						    IF Len(stack) > 1
						    THEN stack # <<>> /\\ Top.phase = "cleanups" /\\ Top.list = <<>> /\\ UNCHANGED vars
						    ELSE Returning

						App ==
					`
				)
			)
		);
		assert.match(out.failures[0] ?? '', /^Scope: the design does not hold/);
	});

	it('fails Waits when a machine moves after stop()', () => {
		const out = check_models(
			[model('Waits')],
			edited('Waits', (text) =>
				text.replace(/^ {4}\/\\ ~stopped\n {4}\/\\ t \\in Steps/m, '    /\\ t \\in Steps')
			)
		);
		assert.match(out.failures[0] ?? '', /^Waits: the design does not hold/);
	});

	it('fails Queue when the deadline timer never fires, though every holder releases', () => {
		const out = check_models(
			[model('Queue')],
			edited('Queue', (text) =>
				text.replace(/^DeadlineComes\(j\) ==$/m, 'DeadlineComes(j) ==\n    /\\ FALSE')
			)
		);
		assert.ok(
			out.failures.some((f) => /^Queue: .*does not hold/.test(f)),
			out.failures.join('\n')
		);
	});
});
