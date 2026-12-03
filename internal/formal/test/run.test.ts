import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { dedent } from '../../../packages/core/src/contract/dedent.ts';
import { MODELS, type Model } from '../src/models.ts';
import { check_models, formal_modules, owes_nothing } from '../src/run.ts';

const MODULES = formal_modules();

/** The modules with one design's text changed by `edit`, which must change it. */
function edited(design: string, edit: (text: string) => string): Record<string, string> {
	const text = MODULES[design]!;
	const next = edit(text);
	assert.notEqual(next, text, `${design}: the edit changed nothing`);
	return { ...MODULES, [design]: next };
}

const model = (name: string): Model => MODELS.find((m) => m.name === name)!;

/** A design's `Rests`, widened to rest in any state. */
const rests_anywhere = (text: string): string =>
	text.replace(/^Rests ==\n(?: {4}.*\n)+/m, 'Rests == UNCHANGED vars\n');

/** A design, with `added` defined before its app steps. */
const before_app = (text: string, added: string): string =>
	text.replace(
		/^App ==/m,
		dedent`
			${added}

			App ==
		`
	);

/** A design's app steps, with one more that is always there and changes nothing. */
const step_that_changes_nothing = (text: string): string =>
	text.replace(
		/^App ==/m,
		dedent`
			App == AppSteps \\/ UNCHANGED vars

			AppSteps ==
		`
	);

/** A design's action `name(h)`, with handler 3 never taking it. */
const never_for_3 = (name: string) => (text: string) =>
	text.replace(
		new RegExp(`^${name}\\(h\\) ==$`, 'm'),
		dedent`
			${name}(h) ==
			    /\\ h # 3
		`
	);

describe('pnpm formal', () => {
	const clean = check_models(MODELS, MODULES);

	it('finds every design holds and every planted bug caught', () => {
		assert.deepEqual(clean.failures, []);
	});

	for (const m of MODELS) {
		it(`gives the same verdicts and traces for ${m.name} with a step that changes nothing`, () => {
			const out = check_models([m], edited(m.name, step_that_changes_nothing));
			assert.deepEqual(out.failures, []);
			assert.deepEqual(
				[...out.traces.keys()],
				m.bugs.map((b) => `${m.name}.${b.name}.txt`)
			);
			for (const b of m.bugs) {
				if (m.liveness.includes(b.breaks)) continue;
				const file = `${m.name}.${b.name}.txt`;
				assert.equal(out.traces.get(file), clean.traces.get(file), file);
			}
		});

		if (!owes_nothing(MODULES[m.name]!))
			it(`fails ${m.name} when its Rests rests in any state`, () => {
				const out = check_models([m], edited(m.name, rests_anywhere));
				assert.notDeepEqual(out.failures, []);
			});
	}

	it('fails Scope when a close inside a close stands still instead of returning', () => {
		const out = check_models(
			[model('Scope')],
			edited('Scope', (text) =>
				text.replace(/^CloseReturns ==$/m, 'Returning ==').replace(
					/^Rests ==$/m,
					dedent`
						CloseReturns ==
						    IF Len(stack) > 1
						    THEN stack # <<>> /\\ Top.phase = "cleanups" /\\ Top.list = <<>> /\\ UNCHANGED vars
						    ELSE Returning

						Rests ==
					`
				)
			)
		);
		assert.match(out.failures[0] ?? '', /^Scope: the design does not hold/);
	});

	for (const step of ['WorkSettled', 'TakenBack'])
		it(`fails Mailbox when ${step} never comes for one handler, with its liveness property and with none`, () => {
			const mailbox = model('Mailbox');
			const modules = edited('Mailbox', never_for_3(step));
			const out = check_models([mailbox], modules);
			assert.match(out.failures[0] ?? '', /^Mailbox: the design does not hold/);
			const blind = check_models(
				[
					{ ...mailbox, liveness: [], bugs: mailbox.bugs.filter((b) => b.breaks !== 'GetsItsTurn') }
				],
				modules
			);
			assert.match(
				blind.failures[0] ?? '',
				/^Mailbox: the design does not hold: invariant GoesOnOrRests/
			);
		});

	it('fails a design whose fairness names a step of the app, and says so', () => {
		const out = check_models(
			[model('Mailbox')],
			edited('Mailbox', (text) => before_app(text, 'Fair == WF_vars(AppPosts(1))'))
		);
		assert.deepEqual(out.failures, [
			'Mailbox: Mailbox.tla states fairness itself (WF_...): the run builds it, weak fairness on each OwedBy(o) and nothing else, so it is only ever on what the design owes'
		]);
	});

	it('fails fairness written in a module the design reads, and says so', () => {
		const out = check_models(
			[model('Lock')],
			edited('Prelude', (text) => text.replace(/^====$/m, 'Fair(v, A) == WF_v(A)\n===='))
		);
		assert.deepEqual(out.failures, [
			'Lock: Prelude.tla states fairness itself (WF_...): the run builds it, weak fairness on each OwedBy(o) and nothing else, so it is only ever on what the design owes'
		]);
	});

	it('fails a design whose Rests reads what is enabled, and says so', () => {
		const out = check_models(
			[model('Lock')],
			edited('Lock', (text) =>
				rests_anywhere(text).replace(
					/^Rests == UNCHANGED vars$/m,
					'Rests == ~ENABLED <<\\E o \\in Owers : OwedBy(o)>>_vars /\\ UNCHANGED vars'
				)
			)
		);
		assert.deepEqual(out.failures, [
			'Lock: Lock.tla reads ENABLED: only the run reads what is enabled, so a Rests or a property written from it says nothing of its own; write it from the state'
		]);
	});

	it('fails a design whose Rests reads what it owes, and says so', () => {
		for (const owed of ['OwedBy(o)', 'Frees(o)']) {
			const out = check_models(
				[model('Lock')],
				edited('Lock', (text) =>
					rests_anywhere(text).replace(
						/^Rests == UNCHANGED vars$/m,
						`Rests == UNCHANGED vars /\\ ~\\E o \\in Owers : ${owed}`
					)
				)
			);
			assert.deepEqual(out.failures, [
				`Lock: Lock.tla's Rests reads ${owed.slice(0, owed.indexOf('('))}, which is what it owes: write Rests from the state (nothing held, nobody waiting), never from what it owes`
			]);
		}
	});

	it('fails a design whose owed steps go round for ever without ending, with no liveness property of its own', () => {
		const scope = model('Scope');
		const out = check_models(
			[{ ...scope, liveness: [], bugs: scope.bugs.filter((b) => b.breaks !== 'ClosesReturn') }],
			edited('Scope', (text) => text.replace('Bug("close_spins")', 'TRUE'))
		);
		assert.match(out.failures[0] ?? '', /^Scope: the design does not hold: liveness/);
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
		assert.match(out.failures[0] ?? '', /^Queue: .*does not hold/);
	});

	it('fails a design that owes nothing when its model does not say why', () => {
		const lock = model('Lock');
		const out = check_models(
			[{ ...lock, liveness: [], bugs: lock.bugs.filter((b) => b.breaks !== 'WaiterServed') }],
			edited('Lock', (text) =>
				rests_anywhere(text)
					.replace(/^Owers == Owners$/m, 'Owers == {}')
					.replace(/^App ==$/m, 'App ==\n    \\/ \\E o \\in Owners : Frees(o)')
			)
		);
		assert.deepEqual(out.failures, [
			'Lock: Lock.tla owes nothing (Owers == {}), and its model does not say why (owes_nothing): a design with anything in flight owes that it ends'
		]);
	});

	it('fails a design that writes its own Spec, and says so', () => {
		const out = check_models(
			[model('Queue')],
			edited('Queue', (text) => before_app(text, 'Spec == Init /\\ [][App]_vars'))
		);
		assert.deepEqual(out.failures, [
			'Queue: Queue.tla defines Spec itself: the run builds Owed, Next and Spec from App, Owers, OwedBy and Rests'
		]);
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
