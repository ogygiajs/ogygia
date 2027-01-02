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

describe('pnpm formal, over what the checker reads of a module', () => {
	const ENABLED = /^Lock: Lock\.tla reads ENABLED:/;
	const BUGS = /^Lock: Lock\.tla reads Bugs:/;
	const DEFINES_NEXT = /^Lock: Lock\.tla defines Next itself:/;

	for (const [what, text, refused] of [
		['ENABLED', 'Asked == IF TRUE THEN(* a *)ENABLED App ELSE FALSE', ENABLED],
		['ENABLED, past lines', 'Asked == IF TRUE THEN(* a\n*)ENABLED App ELSE FALSE', ENABLED],
		['Bugs', 'Asked == {b \\in(* a *)Bugs : TRUE}', BUGS],
		['a definition of Next', 'Asked == 1 (*\n*)Next == App', DEFINES_NEXT]
	] as const)
		it(`refuses ${what} written right after a block comment`, () => {
			assert.match(lock_failures(before_init(text))[0] ?? '', refused);
		});

	it('refuses a property that reads Bug through a definition with a comment of two lines in its head', () => {
		const failures = lock_failures((lock) =>
			before_init('Gate(* of\n*) == ~Bug("lifo")')(lock).replace(
				/^InOrderAsked == .*$/m,
				'$& /\\ Gate'
			)
		);
		assert.match(failures[0] ?? '', /^Lock: InOrderAsked reads Bug, through Gate:/);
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

	const CLOSED_THEN_END = dedent`
		\\* *)
		====
	`;

	/** `text`, after words that open a block comment the checker never reads, closed for a reader
	 *  that does by a comment of the module's last line. */
	const after_open_prose = (text: string) =>
		dedent`
			Words the checker skips. (* never closed
			${text.replace(/^====$/m, CLOSED_THEN_END)}
		`;

	it('refuses Bug read in a design after words that open a block comment', () => {
		const failures = lock_failures((lock) =>
			after_open_prose(before_init('Asked(o) == Bug(o)')(lock))
		);
		assert.deepEqual(failures, [READS_BUG_OF_O]);
	});

	it('refuses Bugs read in a promise a design instances, after words that open a block comment', () => {
		const modules = edited('LockPromise', (text) =>
			after_open_prose(
				text.replace(
					/^====$/m,
					dedent`
						CONSTANT Bugs
						Asked == Bugs # {}
						====
					`
				)
			)
		);
		assert.match(
			check_models([model('Lock')], modules).failures[0] ?? '',
			/^Lock: LockPromise\.tla reads Bugs:/
		);
	});

	it('runs a design with words around its module that name what only the run reads', () => {
		const failures = lock_failures(
			(lock) => dedent`
				Bug, Bugs, "ENABLED.
				${lock}
				Bug(o), Bugs, WF_x (*
			`
		);
		assert.deepEqual(failures, []);
	});

	it('refuses Bug read after a module inside a design, and after its end written in a comment', () => {
		const inner = dedent`
			---- MODULE Inner ----
			One == 1
			====
		`;
		const end_in_a_block = dedent`
			(*
			====
			*)
		`;
		for (const before of [inner, end_in_a_block, '\\* ====']) {
			const failures = lock_failures(
				before_init(dedent`
					${before}
					Asked(o) == Bug(o)
				`)
			);
			assert.deepEqual(failures, [READS_BUG_OF_O]);
		}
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
