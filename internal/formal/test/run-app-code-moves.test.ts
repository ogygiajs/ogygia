import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { dedent } from '../../../packages/core/src/contract/dedent.ts';
import { APP_CODE } from '../src/run.ts';
import { MODULES, check_models, small_wake, before_app, model, edited } from './run-support.ts';

describe('pnpm formal', () => {
	it('fails a design whose app can do nothing inside its own code, by the move it cannot take', () => {
		const out = check_models(
			[small_wake()],
			edited('RegionWake', (text) =>
				text.replace(/^AppActs == .*$/m, 'AppActs == call.kind = "none" /\\ ~Pending')
			)
		);
		assert.match(
			out.failures[0] ?? '',
			/^RegionWake: the app cannot (leave|put back|touch|navigate away) exactly where the docs let it \(AppMay_\w+\)/
		);
	});

	it('fails a design whose component can never throw, by the move it cannot take', () => {
		const out = check_models(
			[small_wake()],
			edited('RegionWake', (text) =>
				text.replace(/^Mounts\(r, ok\) ==$/m, 'Mounts(r, ok) ==\n    /\\ ok')
			)
		);
		assert.match(
			out.failures[0] ?? '',
			/^RegionWake: the app cannot throw exactly where the docs let it \(AppMay_throw\)/
		);
	});

	it('fails a move APP_CODE lists that the run gives no effect, a model limiting a move APP_CODE does not list, and a limit that reads the app code running, by the move', () => {
		const wake = small_wake();
		const listed = APP_CODE.RegionWake!;
		assert.deepEqual(
			check_models([wake], MODULES, {
				RegionWake: { ...listed, moves: [...listed.moves, 'sing'] }
			}).failures,
			[
				'RegionWake: APP_CODE lists the move sing, and the run gives it no effect (APP_MOVES): a move is checked by what it does, which the run says, never the model'
			]
		);
		const limits = { ...wake.app_calls!.limits, sing: 'TRUE' };
		assert.deepEqual(
			check_models([{ ...wake, app_calls: { ...wake.app_calls!, limits } }], MODULES).failures,
			['RegionWake: app_calls limits sing, which is no move APP_CODE lists for it']
		);
		for (const limit of ['call.n # 2', 'AppCode # "mount"', '~InAppCall \\/ TRUE'])
			assert.match(
				check_models(
					[
						{
							...wake,
							app_calls: {
								...wake.app_calls!,
								limits: { ...wake.app_calls!.limits, leave: limit }
							}
						}
					],
					MODULES
				).failures.join('\n'),
				/^RegionWake: app_calls limits leave by (call|AppCode|InAppCall), which is no size of the model \(it reads call/,
				limit
			);
	});

	it('fails a limit that reads the app code running through a definition of its own, by the definition', () => {
		const wake = small_wake();
		const aliased = edited('RegionWake', (text) =>
			text.replace(
				/^AppCode == call\.kind$/m,
				dedent`
					AppCode == call.kind
					NotSecond == ~(call.kind = "mount" /\\ call.n = 1)
					SecondHand == NotSecond
				`
			)
		);
		for (const name of ['NotSecond', 'SecondHand'])
			assert.match(
				check_models(
					[
						{
							...wake,
							app_calls: {
								...wake.app_calls!,
								limits: {
									...wake.app_calls!.limits,
									leave: `left < MaxLeaves /\\ ${name}`
								}
							}
						}
					],
					aliased
				).failures.join('\n'),
				new RegExp(
					`^RegionWake: app_calls limits leave by ${name}, which is no size of the model \\(it reads call;`
				),
				name
			);
	});

	it('fails a limit that reads a variable no size of the model counts, though it tracks the app code running, by the variable', () => {
		const wake = small_wake();
		const no_leave_while_waking = edited('RegionWake', (text) =>
			text.replace(/^Leaves\(r\) ==$/m, 'Leaves(r) ==\n    /\\ ~(InAppCall /\\ wake[r] = "waking")')
		);
		assert.ok(
			check_models([wake], no_leave_while_waking).failures.some((f) =>
				f.startsWith(
					'RegionWake: the app cannot leave exactly where the docs let it (AppMay_leave)'
				)
			)
		);
		const limits = {
			...wake.app_calls!.limits,
			leave: 'left < MaxLeaves /\\ wake[r] # "waking"'
		};
		assert.match(
			check_models(
				[{ ...wake, app_calls: { ...wake.app_calls!, limits } }],
				no_leave_while_waking
			).failures.join('\n'),
			/^RegionWake: app_calls limits leave by wake, which is no size of the model/
		);
	});

	it('fails a limit that reads other state through a definition whose body starts at the start of a line, by the definition', () => {
		const wake = small_wake();
		const unindented = edited('RegionWake', (text) =>
			before_app(
				text,
				dedent`
					StillOut(r) ==
					IF wake[r] = "waking" THEN FALSE ELSE TRUE
				`
			)
		);
		assert.match(
			check_models(
				[
					{
						...wake,
						app_calls: {
							...wake.app_calls!,
							limits: {
								...wake.app_calls!.limits,
								leave: 'left < MaxLeaves /\\ StillOut(r)'
							}
						}
					}
				],
				unindented
			).failures.join('\n'),
			/^RegionWake: app_calls limits leave by StillOut, which is no size of the model \(it reads wake;/
		);
	});

	for (const [move, limit] of [
		['leave', 'left < MaxLeaves /\\ visit[r] < MaxVisits'],
		['put_back', 'visit[r] < MaxVisits']
	] as const)
		it(`fails a limit of sizes alone that refuses where the design's own app step can still ${move.replace('_', ' ')}, by the move`, () => {
			const wake = model('RegionWake');
			const out = check_models(
				[
					{
						...wake,
						bugs: [],
						app_calls: {
							...wake.app_calls!,
							limits: { ...wake.app_calls!.limits, [move]: limit }
						}
					}
				],
				MODULES
			);
			assert.ok(
				out.failures.some((f) =>
					f.startsWith(
						`RegionWake: the app cannot ${move.replace('_', ' ')} exactly where the docs let it (AppMay_${move})`
					)
				),
				out.failures.join('\n')
			);
		});

	for (const [action, move] of [
		['Fires(r)', 'touch'],
		['Leaves(r)', 'leave'],
		['Connects(r)', 'put back'],
		['NavigatesAway', 'navigate away']
	] as const)
		it(`fails a design whose ${action} is never taken inside app code, though a throw or a return is, by the move (${move})`, () => {
			const out = check_models(
				[small_wake()],
				edited('RegionWake', (text) =>
					text.replace(
						new RegExp(`^${action.replace(/[()]/g, '\\$&')} ==$`, 'm'),
						`${action} ==\n    /\\ ~InAppCall`
					)
				)
			);
			assert.ok(
				out.failures.some((f) =>
					f.startsWith(
						`RegionWake: the app cannot ${move} exactly where the docs let it (AppMay_${move.replace(' ', '_')})`
					)
				),
				out.failures.join('\n')
			);
		});

	it('fails a limit that never holds, and one narrowed away from a kind of app code, by the move and the kind', () => {
		const wake = small_wake();
		const limits = wake.app_calls!.limits!;
		const never = check_models(
			[
				{
					...wake,
					app_calls: {
						...wake.app_calls!,
						limits: { ...limits, touch: 'FALSE' }
					}
				}
			],
			MODULES
		);
		assert.ok(
			never.failures.some((f) =>
				f.startsWith(
					'RegionWake: inside its module code, no state the design reaches lets the app touch (AppMayReach_touch_module holds'
				)
			),
			never.failures.join('\n')
		);
		const narrowed = `${limits.leave!} /\\ renders = 0`;
		const out = check_models(
			[
				{
					...wake,
					app_calls: {
						...wake.app_calls!,
						limits: { ...limits, leave: narrowed }
					}
				}
			],
			MODULES
		);
		assert.ok(
			out.failures.some((f) =>
				f.startsWith(
					'RegionWake: inside its render code, no state the design reaches lets the app leave (AppMayReach_leave_render holds'
				)
			),
			out.failures.join('\n')
		);
		assert.ok(
			!out.failures.some((f) => f.includes('AppMayReach_leave_module')),
			out.failures.join('\n')
		);
	});
});
