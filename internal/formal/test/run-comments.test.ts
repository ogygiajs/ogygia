import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { dedent } from '../../../packages/core/src/contract/dedent.ts';
import { check_models, edited, model } from './run-support.ts';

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

describe('pnpm formal, over comments and strings', () => {
	it('runs a design whose comments and strings name what only the run reads', () => {
		const failures = lock_failures((lock) =>
			before_init(dedent`
				\\* Each Bug is planted in a step. Only the run reads Bugs and ENABLED, and states WF_vars(App).
				(* The same in a block: Bug, Bugs, ENABLED, SF_vars(App).
				   (* A block in a block: Bug(o). *) Still a comment: Bug(o).
				Next == App
				*)
				Words == {"Bug", "Bugs", "ENABLED", "WF_vars", "(*"}
			`)(lock).replace(/^App ==$/m, 'App == (* no Bug is read here *)')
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

	it('refuses a size that only a comment in a block names', () => {
		const failures = lock_failures((lock) =>
			lock.replace('asks < MaxAsks', 'asks < 3 (* MaxAsks *)')
		);
		assert.match(
			failures[0] ?? '',
			/^Lock: neither Init nor any step of Lock\.tla reads MaxAsks, through any definition/
		);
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
