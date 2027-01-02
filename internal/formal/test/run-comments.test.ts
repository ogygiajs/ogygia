import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { dedent } from '../../../packages/core/src/contract/dedent.ts';
import { MODULES, check_models, edited, model } from './run-support.ts';

/** What the run finds of Lock with its text changed by `edit`. */
const lock_failures = (edit: (text: string) => string) =>
	check_models([model('Lock')], edited('Lock', edit)).failures;

/** Lock, with `text` written before its `Init`. */
const before_init = (text: string) => (lock: string) =>
	lock.replace(
		/^Init ==$/m,
		() => dedent`
			${text}

			Init ==
		`
	);

const READS_BUG_OF_O =
	'Lock: Lock.tla reads Bug other than as Bug("name") (Bug(o)): a design asks Bug("name") of one of its planted bugs, by name';

/** What the run says of Lock.tla where its text cannot be read for sure. */
const UNREAD = /^Lock: Lock\.tla, line \d+: /;

describe('pnpm formal, over comments and strings', () => {
	it('runs a design whose comments and strings name what only the run reads', () => {
		const failures = lock_failures((lock) =>
			before_init(dedent`
				\\* Each Bug is planted in a step. Only the run reads Bugs and ENABLED, and states WF_vars(App).
				\\* Bug(o) (* opens no block
				\\* Next == App
				Words == {"Bug", "Bugs", "ENABLED", "WF_vars", "(*", "*)", "===="} \\* Bug(o)
			`)(lock).replace(/^App ==$/m, 'App == \\* no Bug is read here')
		);
		assert.deepEqual(failures, []);
	});

	it('refuses Bug read between two lines whose comments hold the marks of a block', () => {
		const failures = lock_failures(
			before_init(dedent`
				\\* (* opens no block
				Asked(o) == Bug(o)
				\\* *) closes none
			`)
		);
		assert.deepEqual(failures, [READS_BUG_OF_O]);
	});

	it('refuses Bug read after a string that holds the mark of a block', () => {
		const failures = lock_failures(
			before_init(dedent`
				Mark == "(*"
				Asked(o) == Bug(o)
				Ends == "*)"
			`)
		);
		assert.deepEqual(failures, [READS_BUG_OF_O]);
	});

	it('refuses a size fixed by the design between two lines whose comments hold the marks of a block', () => {
		const failures = lock_failures(
			before_init(dedent`
				\\* (* opens no block
				MaxAsks == 3
				\\* *) closes none
			`)
		);
		assert.match(failures[0] ?? '', /^Lock: Lock\.tla defines MaxAsks, a constant LEAST gives/);
	});

	it('refuses a size that only a comment names', () => {
		const failures = lock_failures((lock) =>
			lock.replace('asks < MaxAsks', 'asks < 3 \\* MaxAsks')
		);
		assert.match(
			failures[0] ?? '',
			/^Lock: neither Init nor any step of Lock\.tla reads MaxAsks, through any definition/
		);
	});

	it('reads every variable of a declaration with a comment on a line of its own', () => {
		const failures = lock_failures((lock) =>
			lock
				.replace(/^VARIABLES .*$/m, (line) =>
					line.replace(' asks,', '\n    \\* of each ask\n    asks,')
				)
				.replace(
					'\\E o \\in Owners : Takes(o)',
					'\\E o \\in {x \\in Owners : asks >= 0} : Takes(o)'
				)
		);
		assert.match(failures[0] ?? '', /^Lock: App /);
		assert.match(failures[0] ?? '', /state/);
	});
});

describe('pnpm formal, over a module it could read otherwise than the checker', () => {
	for (const [what, text] of [
		['a definition after a block comment of two lines', 'Asked == 1 (* a\n*)Next == App'],
		['a definition indented by a block comment', 'Asked == 1 (* a\n*)  Gate == Bug("lifo")'],
		[
			'code after the operator \\\\ and a star',
			dedent`
				Asked == {1} \\\\* (*
				Gate == Bug("lifo")
				\\* *)
			`
		],
		[
			'code after an escaped line break',
			dedent`
				Asked == "a\\
				(*"
				Gate == Bug("lifo")
				Ends == "*)"
			`
		],
		['a block comment in a block comment', '(* a (* Bug(o) *) b *)'],
		['ENABLED right after a block comment', 'Asked == IF TRUE THEN(* a *)ENABLED App ELSE FALSE'],
		['a head over two lines', 'Gate(* of\n*) == ~Bug("lifo")'],
		['an indented definition', 'Asked == 1\n  Gate == Bug("lifo")'],
		[
			'a definition between fields named LET and IN',
			dedent`
				A == [LET |-> 1]
				  Gate == 1
				  B == [IN |-> 1]
			`
		],
		[
			'a module in it',
			dedent`
				---- MODULE Inner ----
				One == 1
				====
				Asked(o) == Bug(o)
			`
		],
		['a second end', '====\nAsked(o) == Bug(o)']
	] as const)
		it(`refuses a design with ${what}`, () => {
			const failures = lock_failures(before_init(text));
			assert.equal(failures.length, 1);
			assert.match(failures[0]!, UNREAD);
		});

	it('refuses a design with words around its module', () => {
		for (const around of [
			(lock: string) => `Words the checker skips. (* never closed\n${lock}`,
			(lock: string) => `${lock}\nWords the checker skips.`
		]) {
			const failures = lock_failures(around);
			assert.equal(failures.length, 1);
			assert.match(failures[0]!, UNREAD);
		}
	});

	it('refuses each module its run reads that it cannot read for sure, by name', () => {
		const end_of = (text: string) => text.replace(/^====$/m, '(* a *)\n====');
		const modules = {
			...edited('LockPromise', end_of),
			Prelude: end_of(MODULES.Prelude!),
			Queue: end_of(MODULES.Queue!)
		};
		const { failures } = check_models([model('Lock')], modules);
		assert.equal(failures.length, 2);
		assert.match(failures[0]!, /^Lock: Prelude\.tla, line \d+: .*block comment/);
		assert.match(failures[1]!, /^Lock: LockPromise\.tla, line \d+: .*block comment/);
	});
});

describe('pnpm formal, where a planted run starts', () => {
	const NOT_CHECKED = /^Lock: planted bug lifo: where its run starts could not be checked \(/;

	it('says an ASSUME that fails only with a bug planted as what it is, not as another start', () => {
		const failures = lock_failures(before_init('ASSUME ~Bug("lifo")'));
		assert.equal(failures.length, 1);
		assert.match(failures[0]!, NOT_CHECKED);
	});

	it('says an Init that cannot be worked out with a bug planted as what it is, not as another start', () => {
		const failures = lock_failures((lock) =>
			lock.replace(
				/^ {4}\/\\ asks = 0$/m,
				'    /\\ asks = IF Bug("lifo") THEN CHOOSE n \\in {} : TRUE ELSE 0'
			)
		);
		assert.equal(failures.length, 1);
		assert.match(failures[0]!, NOT_CHECKED);
	});
});
