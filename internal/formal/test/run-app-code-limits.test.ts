import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { dedent } from '../../../packages/core/src/contract/dedent.ts';
import { LEAST, check_models as check_at } from '../src/run.ts';
import { MODULES, check_models, small_wake, before_app, model, edited } from './run-support.ts';

describe('pnpm formal', () => {
	it('fails a size that is no variable of the design, and one that is the app code running, by the size', () => {
		const wake = small_wake();
		for (const [size, why] of [
			['leaves', 'which is no variable of the design'],
			['call', 'which is the app code running']
		] as const)
			assert.deepEqual(
				check_models(
					[
						{
							...wake,
							app_calls: {
								...wake.app_calls!,
								sizes: [...wake.app_calls!.sizes, size]
							}
						}
					],
					MODULES
				).failures.map((f) => f.split(':').slice(0, 2).join(':')),
				[`RegionWake: app_calls counts ${size} among its sizes, ${why}`]
			);
	});

	for (const [what, action, guard, move] of [
		[
			'a leave outside app code while its region wakes',
			'Leaves(r)',
			'(InAppCall \\/ wake[r] # "waking")',
			'leave'
		],
		['a navigation outside app code', 'NavigatesAway', 'InAppCall', 'navigate away']
	] as const)
		it(`fails a design that refuses ${what}, by the move`, () => {
			const out = check_models(
				[small_wake()],
				edited('RegionWake', (text) =>
					text.replace(
						new RegExp(`^(${action.replace(/[()]/g, '\\$&')} ==\\n    /\\\\ AppActs)$`, 'm'),
						`$1\n    /\\ ${guard}`
					)
				)
			);
			assert.ok(
				out.failures.some((f) =>
					f.startsWith(
						`RegionWake: the app cannot ${move} exactly where the docs let it (AppMay_${move.replace(' ', '_')})`
					)
				),
				out.failures.join('\n') || 'no failure at all'
			);
		});

	for (const property of ['WakeSettles', 'FailedKeepsMarkup'])
		for (const [how, domain, said] of [
			['by name', '{"r1"}', 'RegionWake: RegionWake.tla names "r1", one of Regions'],
			[
				'by a pick',
				'{CHOOSE q \\in Regions : TRUE}',
				`RegionWake: ${property} picks one of Regions`
			]
		] as const)
			it(`fails ${property} checked of one region, ${how}, by the region`, () => {
				const out = check_models(
					[small_wake()],
					edited('RegionWake', (text) =>
						text.replace(
							new RegExp(`^${property} == \\\\A r \\\\in Regions :`, 'm'),
							`${property} == \\A r \\in ${domain} :`
						)
					)
				);
				assert.ok(
					out.failures.some((f) => f.startsWith(said)),
					out.failures.join('\n') || 'no failure at all'
				);
			});

	for (const [how, guard, before] of [
		['as its guard', 'Bug("failed_hydrate_wipes") => ', ''],
		['through a definition', 'Wiped => ', 'Wiped == Bug("failed_hydrate_wipes")\n\n']
	] as const)
		it(`fails a property a planted bug switches off ${how}, where the design itself breaks it, by the property`, () => {
			const out = check_models(
				[small_wake()],
				edited('RegionWake', (text) =>
					text
						.replace(
							'ELSE IF Bug("failed_hydrate_wipes") THEN markup[r] ELSE "server"]',
							'ELSE IF Bug("failed_hydrate_wipes") THEN markup[r] ELSE markup[r]]'
						)
						.replace(/^FailedKeepsMarkup == /m, `${before}FailedKeepsMarkup == ${guard}`)
				)
			);
			assert.ok(
				out.failures.some((f) => f.startsWith('RegionWake: FailedKeepsMarkup reads Bug')),
				out.failures.join('\n') || 'no failure at all'
			);
		});

	it('fails a model that drops a property of its promise together with the bug planted for it, by the property', () => {
		const wake = small_wake();
		const out = check_models(
			[
				{
					...wake,
					invariants: wake.invariants.filter((p) => p !== 'FailedKeepsMarkup'),
					bugs: wake.bugs.filter((b) => b.name !== 'failed_hydrate_wipes')
				}
			],
			MODULES
		);
		assert.ok(
			out.failures.some((f) =>
				f.startsWith('RegionWake: no property it lists reads RegionPromise!FailedKeepsMarkup')
			),
			out.failures.join('\n') || 'no failure at all'
		);
	});

	it('runs a model that waives a property of its promise by name, and fails a waiver of one it reads or of none, by the waiver', () => {
		const whole = model('Whole');
		assert.deepEqual(check_models([whole], MODULES).failures, []);
		const { unread: _unread, ...none } = whole;
		assert.match(
			check_models([none], MODULES).failures[0] ?? '',
			/^Whole: no property it lists reads StalePromise!CanStillCome, StalePromise!ValueIsItsState, StalePromise!StaleOnlyWhenOut, and its model does not waive them/
		);
		for (const [op, said] of [
			['StalePromise!Settled', 'which a property it lists reads'],
			['StalePromise!Nowhere', 'which is no operator of a promise its design instances']
		] as const)
			assert.equal(
				check_models([{ ...whole, unread: { ...whole.unread, [op]: 'a test' } }], MODULES)
					.failures[0],
				`Whole: unread waives ${op}, ${said}${op.endsWith('Settled') ? ': a waiver names only what is left out' : ''}`
			);
	});

	for (const [antecedent, said] of [
		['[]<>(\\A q \\in Regions : wake[q] # "waking")', '<> (eventually)'],
		['<>[](\\A q \\in Regions : wake[q] # "waking")', '<> (eventually)'],
		['[](renders = 0)', '[] (always) outside an action property'],
		["[][renders' = renders]_vars", '[][...]_vars outside an action property'],
		[
			'((\\A q \\in Regions : wake[q] = "armed") ~> (\\A q \\in Regions : wake[q] = "cold"))',
			'~> more than once'
		]
	] as const)
		it(`fails a liveness property that holds only where ${antecedent} does, by the operator`, () => {
			const out = check_models(
				[small_wake()],
				edited('RegionWake', (text) =>
					text.replace(/^WakeSettles == /m, `WakeSettles == ${antecedent} => `)
				)
			);
			assert.ok(
				out.failures.some((f) =>
					f.startsWith(`RegionWake: RegionWake.tla, in WakeSettles, states ${said}`)
				),
				out.failures.join('\n') || 'no failure at all'
			);
		});

	/** Lock, with one more constant `name` and a definition of the design that reads it, read by
	 *  its Init. */
	const lock_with = (name: string, reads: string) =>
		edited('Lock', (text) =>
			text.replace(/^CONSTANTS Owners, MaxTokens, MaxAsks$/m, `$&, ${name}`).replace(
				/^Init ==$/m,
				dedent`
						${reads}

						Init ==
						    /\\ ${reads.split(' ')[0]!} \\in BOOLEAN
					`
			)
		);

	for (const [what, name, value, least, reads] of [
		[
			'a set of kinds it names one by one',
			'Kinds',
			'{"css", "js"}',
			{ by_name: 2, why: 'a test: css and js are told apart' },
			'StylesFirst == "css" \\in Kinds'
		],
		[
			'a constant that is no size',
			'Policy',
			'"fast"',
			{ is: '"fast"', why: 'a test: the policy the code ships' },
			'Fast == Policy = "fast"'
		]
	] as const)
		it(`runs a design with ${what}, declared in the least sizes`, () => {
			const lock = model('Lock');
			const out = check_at(
				[{ ...lock, constants: { ...lock.constants, [name]: value } }],
				lock_with(name, reads),
				undefined,
				{ ...LEAST, Lock: { ...LEAST.Lock!, [name]: least } }
			);
			assert.deepEqual(out.failures, []);
		});

	for (const [what, name, value, least, reads, said] of [
		[
			'a set of names given a plain size',
			'Kinds',
			'{"css", "js"}',
			2,
			'StylesFirst == "css" \\in Kinds',
			'Lock: Kinds is a set of names, and LEAST gives it a plain size'
		],
		[
			'a constant that is no size, at a value other than its own',
			'Policy',
			'"slow"',
			{ is: '"fast"', why: 'a test: the policy the code ships' },
			'Fast == Policy = "fast"',
			'Lock: Policy = "slow", and LEAST holds it to "fast"'
		],
		[
			'a constant that is no size, with no value of its own',
			'Policy',
			'"fast"',
			1,
			'Fast == Policy = "fast"',
			'Lock: Policy = "fast" is no size (a set or a number)'
		]
	] as const)
		it(`fails a design with ${what}, by the constant`, () => {
			const lock = model('Lock');
			const out = check_at(
				[{ ...lock, constants: { ...lock.constants, [name]: value } }],
				lock_with(name, reads),
				undefined,
				{ ...LEAST, Lock: { ...LEAST.Lock!, [name]: least } }
			);
			assert.ok(
				out.failures.some((f) => f.startsWith(said)),
				out.failures.join('\n') || 'no failure at all'
			);
		});

	for (const [constant, value, said] of [
		['MaxLeaves', '1', 'RegionWake: MaxLeaves = 1 is below its least size, 2'],
		['MaxVisits', '1', 'RegionWake: MaxVisits = 1 is below its least size, 2'],
		['Regions', '{"r1"}', 'RegionWake: Regions has 1, below its least size, 2'],
		['MaxSongs', '1', 'RegionWake: MaxSongs has no least size']
	] as const)
		it(`fails a model run with ${constant} = ${value}, below the least size the run keeps apart from it, by the size`, () => {
			const wake = model('RegionWake');
			const out = check_at(
				[{ ...wake, constants: { ...wake.constants, [constant]: value } }],
				MODULES
			);
			assert.ok(
				out.failures.some((f) => f.startsWith(said)),
				out.failures.join('\n') || 'no failure at all'
			);
		});

	for (const value of ['{<<"a", 1>>}', '{{1, 2}}'])
		it(`counts ${value} by its elements, not by the commas inside them, by the size`, () => {
			const lock = model('Lock');
			const out = check_at(
				[{ ...lock, constants: { ...lock.constants, Pairs: value } }],
				lock_with('Pairs', 'HasPairs == Pairs # {}'),
				undefined,
				{ ...LEAST, Lock: { ...LEAST.Lock!, Pairs: 2 } }
			);
			assert.ok(
				out.failures.some((f) => f.startsWith('Lock: Pairs has 1, below its least size, 2')),
				out.failures.join('\n') || 'no failure at all'
			);
		});

	it('fails a design that defines a size LEAST holds as its own operator, with the model running without it, by the size', () => {
		const flights = model('Flights');
		const { MaxFlights: _max, ...rest } = flights.constants;
		const modules = edited('Flights', (text) =>
			text.replace(
				/^CONSTANTS Callers, MaxFlights, Attempts$/m,
				dedent`
					CONSTANTS Callers, Attempts

					MaxFlights == 2
				`
			)
		);
		const out = check_at([{ ...flights, constants: rest }], modules);
		assert.ok(
			out.failures.some((f) =>
				f.startsWith('Flights: its model runs no MaxFlights, and LEAST holds it to at least 3')
			),
			out.failures.join('\n') || 'no failure at all'
		);
		const kept = check_at([flights], modules);
		assert.ok(
			kept.failures.some((f) =>
				f.startsWith('Flights: Flights.tla defines MaxFlights, a constant LEAST gives a least size')
			),
			kept.failures.join('\n') || 'no failure at all'
		);
	});

	for (const [name, what, from, to, pinned] of [
		[
			'Flights',
			'a size read less one',
			/^Flights == 1\.\.MaxFlights$/m,
			'Flights == 1..(MaxFlights - 1)',
			168533
		],
		['PageRetry', 'a size read less one', /^Holes == 1\.\.N$/m, 'Holes == 1..(N - 1)', 30095],
		['PageRetry', 'a budget spent one early', /spent >= Budget$/m, 'spent >= Budget - 1', 30095]
	] as const)
		it(`fails ${name} with ${what}, by the states its model says it has`, () => {
			const out = check_at(
				[model(name)],
				edited(name, (text) => text.replace(from, to))
			);
			assert.ok(
				out.failures.some((f) =>
					new RegExp(
						`^${name}: with no bug planted, the design has \\d+ states at its sizes, and its model says ${pinned}`
					).test(f)
				),
				out.failures.join('\n') || 'no failure at all'
			);
		});

	it('fails a design that declares a size and never reads it, so the model runs at its least size in name only, by the size', () => {
		const out = check_at(
			[model('Flights')],
			edited('Flights', (text) => text.replace(/^Flights == 1\.\.MaxFlights$/m, 'Flights == 1..2'))
		);
		assert.ok(
			out.failures.some((f) =>
				f.startsWith('Flights: neither Init nor any step of Flights.tla reads MaxFlights')
			),
			out.failures.join('\n') || 'no failure at all'
		);
	});

	for (const [how, from] of [
		['an antecedent of its own', '(caller[c] = "waiting" /\\ Cardinality(Waiting(joined[c])) > 1)'],
		[
			'its promise over other words',
			'~P!Heard(caller[c] = "waiting" /\\ Cardinality(Waiting(joined[c])) > 1)'
		]
	] as const)
		it(`fails a liveness property that leads, by ${how}, only from the states where its planted bug shows, by the property`, () => {
			const out = check_at(
				[model('Flights')],
				edited('Flights', (text) =>
					text.replace('~P!Heard(caller[c] = "waiting") ~>', `${from} ~>`)
				)
			);
			assert.ok(
				out.failures.some((f) => f.startsWith('Flights: CallerHears leads from')),
				out.failures.join('\n') || 'no failure at all'
			);
		});

	for (const [design, property, element, guard, before, said] of [
		['Flights', 'LastOutStops', 'f', 'f = 1 => ', '', 'f = 1'],
		['HydrateDrain', 'LeftHoldsNoTurn', 'r', 'r = 1 => ', '', 'r = 1'],
		[
			'Flights',
			'LastOutStops',
			'f',
			'First(f) => ',
			'First(g) == g \\in {1}\n\n',
			'g \\in {1}, in First'
		]
	] as const)
		it(`fails ${property} checked only where ${element} = 1, a number set's first element${before === '' ? '' : ', through a definition of its own'}, by the element`, () => {
			const out = check_at(
				[model(design)],
				edited(design, (text) =>
					text.replace(
						new RegExp(`^(${property} == \\\\A ${element} \\\\in \\w+ : )`, 'm'),
						`${before}$1${guard}`
					)
				)
			);
			assert.ok(
				out.failures.some((f) =>
					f.startsWith(
						`${design}: ${property} tells ${said.startsWith('g') ? 'g' : element} apart from the rest by ${said}`
					)
				),
				out.failures.join('\n') || 'no failure at all'
			);
		});

	it('fails a model that calls app code APP_CODE lists nothing for, and one APP_CODE lists that names none', () => {
		const wake = small_wake();
		assert.deepEqual(check_models([wake], MODULES, {}).failures, [
			'RegionWake: app_calls names app code the design calls, and APP_CODE (run.ts) lists no kinds of app code or moves for it: what the docs let the app do there is listed apart from the model'
		]);
		const { app_calls: _calls, ...none } = wake;
		assert.match(
			check_models([none], MODULES).failures[0] ?? '',
			/^RegionWake: APP_CODE lists the app code it calls \(module, mount, effects, render\), and its model names none/
		);
	});

	it('fails a design where a leave inside app code takes every region off, by the move', () => {
		const out = check_models(
			[small_wake()],
			edited('RegionWake', (text) =>
				text.replace(
					'    /\\ dom\' = [dom EXCEPT ![r] = "out"]',
					'    /\\ dom\' = IF InAppCall THEN [q \\in Regions |-> "out"] ELSE [dom EXCEPT ![r] = "out"]'
				)
			)
		);
		assert.ok(
			out.failures.some((f) =>
				f.startsWith(
					'RegionWake: the app cannot leave exactly where the docs let it (AppMay_leave)'
				)
			),
			out.failures.join('\n')
		);
	});

	it('fails a design that never reaches the app code it says it calls', () => {
		const out = check_models(
			[small_wake()],
			edited('RegionWake', (text) =>
				text.replace(/^Called\(kind, r, v, n\) == .*$/m, 'Called(kind, r, v, n) == NoCall')
			)
		);
		assert.ok(
			out.failures.some((f) =>
				f.startsWith(
					'RegionWake: app_calls says the design calls app code (call), and no state it reaches is inside its module code'
				)
			),
			out.failures.join('\n')
		);
	});

	for (const [what, field, narrowing, guard] of [
		[
			'one region',
			'call',
			'Narrowed == IF call.r = (CHOOSE x \\in Regions : TRUE) THEN call ELSE NoCall',
			'~(InAppCall /\\ call.r # (CHOOSE x \\in Regions : TRUE))'
		],
		[
			'first attempts',
			'call',
			'Narrowed == IF call.n <= 1 THEN call ELSE NoCall',
			'~(InAppCall /\\ call.n > 1)'
		],
		[
			'one armed region',
			'wake',
			'Narrowed == [q \\in Regions |-> IF q = (CHOOSE x \\in Regions : TRUE) THEN wake[q] ELSE "cold"]',
			'~(InAppCall /\\ r # (CHOOSE x \\in Regions : TRUE))'
		]
	] as const)
		it(`fails a design that never touches inside app code outside ${what}, by the move, and a model that names an expression narrowed to ${what} as where the design keeps it, by the name`, () => {
			const wake = small_wake();
			const out = check_models(
				[wake],
				edited('RegionWake', (text) =>
					text.replace(/^Fires\(r\) ==$/m, `Fires(r) ==\n    /\\ ${guard}`)
				)
			);
			assert.ok(
				out.failures.some((f) => f.includes('AppMay_touch')),
				out.failures.join('\n') || 'no failure at all'
			);
			assert.match(
				check_models(
					[{ ...wake, app_calls: { ...wake.app_calls!, [field]: 'Narrowed' } }],
					edited('RegionWake', (text) => before_app(text, narrowing))
				).failures.join('\n'),
				/^RegionWake: app_calls names Narrowed as .*, which is no variable of the design/
			);
		});

	it('fails a design that never runs one kind of app code APP_CODE lists, by the kind', () => {
		const out = check_models(
			[small_wake()],
			edited('RegionWake', (text) =>
				text.replace(/^Updates\(r\) ==$/m, 'Updates(r) ==\n    /\\ FALSE')
			)
		);
		assert.ok(
			out.failures.some((f) =>
				f.startsWith(
					'RegionWake: app_calls says the design calls app code (call), and no state it reaches is inside its render code'
				)
			),
			out.failures.join('\n')
		);
	});

	it("fails sizes that are the app's failures, a region's place or its wake, by the size", () => {
		const wake = small_wake();
		for (const [size, holds] of [
			['broke', "the app's failures"],
			['dom', "each region's place"],
			['wake', "each region's wake"]
		] as const)
			assert.deepEqual(
				check_models(
					[
						{
							...wake,
							app_calls: {
								...wake.app_calls!,
								sizes: [...wake.app_calls!.sizes, size]
							}
						}
					],
					MODULES
				).failures.map((f) => f.split(':').slice(0, 2).join(':')),
				[`RegionWake: app_calls counts ${size} among its sizes, which is ${holds}`]
			);
	});
});
