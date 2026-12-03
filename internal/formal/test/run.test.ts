import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { dedent } from '../../../packages/core/src/contract/dedent.ts';
import { MODELS, type Model } from '../src/models.ts';
import { check_models, formal_modules } from '../src/run.ts';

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

/** A design's `Next`, with a step that is always there and changes nothing. */
const step_that_changes_nothing = (text: string): string =>
	text.replace(
		/^Next ==$/m,
		dedent`
			Next ==
			    \\/ UNCHANGED vars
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

	it('fails Mailbox when it never gives one handler its turn back once its work settled', () => {
		const out = check_models(
			[model('Mailbox')],
			edited('Mailbox', (text) =>
				text.replace(
					/^WorkSettles\(h\) ==\n {4}\/\\ pc\[h\] = "waiting"$/m,
					'WorkSettles(h) ==\n    /\\ pc[h] = "waiting"\n    /\\ h # 3'
				)
			)
		);
		assert.match(out.failures[0] ?? '', /^Mailbox: the design does not hold/);
	});

	it('fails a design whose fairness names a step of the app, and says so', () => {
		const out = check_models(
			[model('Mailbox')],
			edited('Mailbox', (text) =>
				text.replace(
					/^Spec ==\n {4}\/\\ Init \/\\ \[\]\[Next\]_vars$/m,
					'Spec ==\n    /\\ Init /\\ [][Next]_vars\n    /\\ WF_vars(AppPosts(1))'
				)
			)
		);
		assert.ok(
			out.failures.some((f) => /^Mailbox: .*fairness/.test(f)),
			out.failures.join('\n')
		);
	});

	it('fails a model whose every planted progress bug also breaks a safety property', () => {
		const queue = model('Queue');
		const out = check_models(
			[{ ...queue, bugs: queue.bugs.filter((b) => b.name !== 'release_refused_while_waited') }],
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
