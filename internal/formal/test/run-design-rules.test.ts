import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { dedent } from '../../../packages/core/src/contract/dedent.ts';
import { DEADLOCK } from '../src/models.ts';
import {
	MODULES,
	check_models,
	busy_is,
	before_app,
	never_for_3,
	made,
	model,
	edited
} from './run-support.ts';

describe('pnpm formal', () => {
	for (const step of ['WorkSettled', 'TakenBack'])
		it(`fails Mailbox when ${step} never comes for one handler, with its liveness property and with none`, () => {
			const mailbox = model('Mailbox');
			const modules = edited('Mailbox', never_for_3(step));
			const out = check_models([mailbox], modules);
			assert.match(out.failures[0] ?? '', /^Mailbox: the design does not hold/);
			const blind = check_models(
				[
					{
						...mailbox,
						liveness: [],
						bugs: mailbox.bugs.filter((b) => b.breaks !== 'GetsItsTurn'),
						unread: {
							...mailbox.unread,
							'MailboxPromise!AsksATurn': 'a test: its liveness property left out',
							'MailboxPromise!GetsATurn': 'a test: its liveness property left out'
						}
					}
				],
				modules
			);
			assert.match(
				blind.failures[0] ?? '',
				/^Mailbox: the design does not hold: invariant GoesOnOrRests/
			);
		});

	/** RegionHole, with its fetch's landing `Lands(f, outcome)` first asked `gate`, after `before`. */
	const lands_when =
		(gate: string, before = '') =>
		(text: string) =>
			text.replace(/^Lands\(f, outcome\) ==$/m, `${before}Lands(f, outcome) ==\n    /\\ ${gate}`);

	/** Every planted bug of RegionHole that a fetch's failure shows. */
	const CAN_FAIL =
		'CanFail == Bug("retry_over_answer") \\/ Bug("fail_shows_fallback") \\/ Bug("fail_untold") \\/ Bug("retry_timer_lost") \\/ Bug("leave_keeps_retry") \\/ Bug("twin_keeps_retry")\n\n';

	const TAKEN_WITH_BUG =
		/^RegionHole: Lands\(o\[2\], outcome\) at <<\d, "failed">> changes the state with planted bug \w+ where the design with no bug planted cannot take it \(bug_adds_step\)/;

	const NEVER_FAILS =
		/^RegionHole: with no bug planted, Lands\(o\[2\], outcome\) at <<\d, "failed">> never changes the state \(never_taken\)/;

	it('fails a design whose fetch fails only when a planted bug lets it, where the design itself never tells a fetch out of tries, by the step and the bug', () => {
		const out = check_models(
			[model('RegionHole')],
			edited('RegionHole', (text) =>
				lands_when(
					'outcome # "failed" \\/ CanFail',
					CAN_FAIL
				)(text).replace(
					`/\\ told' = (hole' = "failed" /\\ ~Bug("fail_untold"))`,
					`/\\ told' = IF tries + 1 >= MaxTries /\\ answer = "none" THEN FALSE ELSE (hole' = "failed" /\\ ~Bug("fail_untold"))`
				)
			)
		);
		assert.ok(
			out.failures.some((f) => NEVER_FAILS.test(f)),
			out.failures.join('\n')
		);
		assert.ok(
			out.failures.some((f) => TAKEN_WITH_BUG.test(f)),
			out.failures.join('\n')
		);
	});

	it('fails a design whose fetch fails with nothing on screen only when a planted bug lets it, though it fails with an answer up, by the step and the bug', () => {
		const out = check_models(
			[model('RegionHole')],
			edited(
				'RegionHole',
				lands_when('outcome # "failed" \\/ CanFail \\/ answer # "none"', CAN_FAIL)
			)
		);
		assert.ok(!out.failures.some((f) => NEVER_FAILS.test(f)), out.failures.join('\n'));
		assert.ok(
			out.failures.some((f) => TAKEN_WITH_BUG.test(f)),
			out.failures.join('\n')
		);
	});

	it('fails a design one of whose steps never changes the state at some value with no bug planted, by the step and the value', () => {
		const out = check_models(
			[model('RegionHole')],
			edited('RegionHole', lands_when('outcome # "kept"'))
		);
		assert.deepEqual(
			out.failures.map((f) => f.split(/ \(never_taken\)|: what a model checks/)[0]),
			[
				'RegionHole: with no bug planted, the design has 12345 states at its sizes, and its model says 15917',
				'RegionHole: with no bug planted, Lands(o[2], outcome) at <<1, "kept">> never changes the state',
				'RegionHole: with no bug planted, Lands(o[2], outcome) at <<2, "kept">> never changes the state',
				'RegionHole: with no bug planted, Lands(o[2], outcome) at <<3, "kept">> never changes the state'
			]
		);
	});

	it('fails a design whose app or owed steps read a planted bug outside the steps they name, by the step', () => {
		const out = check_models(
			[model('RegionHole')],
			edited('RegionHole', (text) =>
				text.replace(/^ {4}\\\/ Remints$/m, '    \\/ ~Bug("late_paints") /\\ Remints')
			)
		);
		assert.deepEqual(
			out.failures.map((f) => f.split(':').slice(0, 2).join(':')),
			['RegionHole: App reads Bug outside the steps it names (~Bug("late_paints") /\\ Remints)']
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

	it('fails a design whose Busy reads what is enabled, and says so', () => {
		const out = check_models(
			[model('Lock')],
			edited('Lock', busy_is('ENABLED <<OwedBy(o)>>_vars'))
		);
		assert.deepEqual(out.failures, [
			'Lock: Lock.tla reads ENABLED: only the run reads what is enabled, so Busy or a property written from it says nothing of its own; write it from the state'
		]);
	});

	it('runs a Busy written through other definitions as any other', () => {
		const out = check_models(
			[model('Lock')],
			edited('Lock', (text) =>
				busy_is('Holds(o) \\/ Waits(o)')(text).replace(
					/^Busy\(o\) ==/m,
					dedent`
						Holds(o) == tok[o] # 0
						Waits(o) == Queued(o)
						Busy(o) ==
					`
				)
			)
		);
		assert.deepEqual(out.failures, []);
	});

	it('fails a design that writes its own Rests, however it is spaced, or in a module it extends, and says so', () => {
		const lock = model('Lock');
		const rests = 'Rests == cur = 0 /\\ queue = <<>> /\\ UNCHANGED vars';
		for (const written of [rests, rests.replace(' ==', '=='), rests.replace(' ==', '  ==')]) {
			const out = check_models(
				[lock],
				edited('Lock', (text) => before_app(text, written))
			);
			assert.deepEqual(out.failures, [
				'Lock: Lock.tla defines Rests itself: the run builds Owed, Rests, Next and Spec from App, Owers, OwedBy and Busy, and every rule it holds the design to'
			]);
		}
		const over_two_lines = check_models(
			[lock],
			edited('Lock', (text) => before_app(text, rests.replace(' ==', '\n    ==')))
		);
		assert.equal(over_two_lines.failures.length, 1);
		assert.match(
			over_two_lines.failures[0]!,
			/^Lock: Lock\.tla, line \d+: == of no definition that starts its line/
		);
		const out = check_models(
			[lock],
			edited('Prelude', (text) => text.replace(/^====$/m, 'Rests == TRUE\n===='))
		);
		assert.deepEqual(out.failures, [
			'Lock: Prelude.tla defines Rests itself: the run builds Owed, Rests, Next and Spec from App, Owers, OwedBy and Busy, and every rule it holds the design to'
		]);
	});

	it('fails two owed that pass their work back and forth for ever, each briefly done on every lap', () => {
		const modules = {
			...MODULES,
			PingPong: dedent`
				---- MODULE PingPong ----
				EXTENDS Naturals, Planted
				VARIABLES turn, laps
				vars == <<turn, laps>>
				Init == turn = 0 /\\ laps = 0
				Serves == turn = 0 /\\ turn' = 1 /\\ UNCHANGED laps
				Passes(o) == turn = o /\\ turn' = (IF Bug("drops") THEN 0 ELSE 3 - o) /\\ laps' = (laps + 1) % 2
				App == Serves
				Owers == {1, 2}
				Busy(o) == turn = o
				OwedBy(o) == Passes(o)
				====
			`
		};
		const out = check_models(
			[made('PingPong', [{ name: 'drops', breaks: DEADLOCK, what: 'a pass drops the work' }])],
			modules
		);
		assert.match(
			out.failures[0] ?? '',
			/^PingPong: the design does not hold: action-property OnlyTheAppStartsWork/
		);
	});

	it('fails a Busy copied from the guards of what is owed, where a planted bug shows it hides a stuck state', () => {
		const modules = {
			...MODULES,
			Job: dedent`
				---- MODULE Job ----
				EXTENDS Naturals, Planted
				VARIABLES work, ready
				vars == <<work, ready>>
				Init == work = "idle" /\\ ready = FALSE
				Starts == work = "idle" /\\ work' = "busy" /\\ UNCHANGED ready
				Readies == work = "busy" /\\ ~ready /\\ ~Bug("never_ready") /\\ ready' = TRUE /\\ UNCHANGED work
				Ends == work = "busy" /\\ ready /\\ work' = "done" /\\ UNCHANGED ready
				App == Starts
				Owers == {"job"}
				Busy(o) ==
				    \\/ work = "busy" /\\ ~ready /\\ ~Bug("never_ready")
				    \\/ work = "busy" /\\ ready
				OwedBy(o) == Readies \\/ Ends
				P == INSTANCE JobPromise
				JobEnds == P!Works(work) ~> P!Done(work)
				====
			`,
			JobPromise: dedent`
				---- MODULE JobPromise ----
				Works(work) == work = "busy"
				Done(work) == work = "done"
				====
			`
		};
		const bugs = [
			{
				name: 'never_ready',
				breaks: 'JobEnds',
				what: 'the work is never ready'
			}
		];
		const out = check_models([made('Job', bugs, ['JobEnds'], 4)], modules);
		assert.deepEqual(out.failures, [
			'Job: planted bug never_ready breaks JobEnds and passes every safety check, yet WhatStartedEnds holds (ok): Busy is narrower than the work that started, so a stuck state would rest'
		]);
		const honest = {
			...modules,
			Job: modules.Job.replace(/^Busy\(o\) ==\n(?: {4}.*\n)+/m, 'Busy(o) == work = "busy"\n')
		};
		assert.deepEqual(check_models([made('Job', bugs, ['JobEnds'], 4)], honest).failures, []);
	});

	it('fails a design whose owed steps go round for ever without ending, with no liveness property of its own', () => {
		const scope = model('Scope');
		const out = check_models(
			[
				{
					...scope,
					liveness: [],
					bugs: scope.bugs.filter((b) => b.breaks !== 'ClosesReturn'),
					unread: { 'ScopePromise!AllRan': 'a test: its liveness property left out' }
				}
			],
			edited('Scope', (text) => text.replace('Bug("close_spins")', 'TRUE'))
		);
		assert.match(out.failures[0] ?? '', /^Scope: the design does not hold: liveness/);
	});

	it('fails a design that owes nothing when its model does not say why', () => {
		const lock = model('Lock');
		const bugs = lock.bugs.filter((b) => b.breaks !== 'WaiterServed');
		const kept = <T>(of: Readonly<Record<string, T>> = {}) =>
			Object.fromEntries(Object.entries(of).filter(([bug]) => bugs.some((b) => b.name === bug)));
		const rig = lock.rig!;
		const out = check_models(
			[
				{
					...lock,
					liveness: [],
					bugs,
					unrigged: undefined,
					rig: { ...rig, bug_sizes: kept(rig.bug_sizes), unseen: kept(rig.unseen) },
					unread: { 'LockPromise!Served': 'a test: its liveness property left out' }
				}
			],
			edited('Lock', (text) =>
				text
					.replace(/^Owers == Owners$/m, 'Owers == {}')
					.replace(/^App ==$/m, 'App ==\n    \\/ \\E o \\in Owners : Frees(o)')
			)
		);
		assert.deepEqual(out.failures, [
			'Lock: Lock.tla owes nothing (Owers is {}), and its model does not say why (owes_nothing): a design with anything in flight owes that it ends'
		]);
	});

	it('fails a design that writes its own Spec, and says so', () => {
		const out = check_models(
			[model('Queue')],
			edited('Queue', (text) => before_app(text, 'Spec == Init /\\ [][App]_vars'))
		);
		assert.deepEqual(out.failures, [
			'Queue: Queue.tla defines Spec itself: the run builds Owed, Rests, Next and Spec from App, Owers, OwedBy and Busy, and every rule it holds the design to'
		]);
	});

	it('fails a design whose fairness is strong, and says so', () => {
		const out = check_models(
			[model('Mailbox')],
			edited('Mailbox', (text) => before_app(text, 'Fair == SF_vars(AppPosts(1))'))
		);
		assert.deepEqual(out.failures, [
			'Mailbox: Mailbox.tla states fairness itself (SF_...): the run builds it, weak fairness on each OwedBy(o) and nothing else, so it is only ever on what the design owes'
		]);
	});
});
