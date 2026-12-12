import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MODELS } from '../src/models.ts';
import { check_in_workers, check_models, formal_modules, type Outcome } from '../src/run.ts';

/** `out`, with each line's time taken out: the one part of it that differs run to run. */
const timeless = (out: Outcome) => ({
	...out,
	lines: out.lines.map((line) => line.replace(/\(\d+ ms\)/, '(ms)'))
});

describe('pnpm formal in workers', () => {
	it('gives the same outcome as one check of the models on one thread, in the order named, however many run at once', async () => {
		const names = ['Whole', 'Moves'];
		const alone = check_models(
			names.map((name) => MODELS.find((m) => m.name === name)!),
			formal_modules()
		);
		assert.ok(alone.traces.size > 0);
		for (const threads of [1, 2])
			assert.deepEqual(timeless(await check_in_workers(names, threads)), timeless(alone));
	});

	it('fails a model whose worker throws, by its name, and checks the models after it', async () => {
		const out = await check_in_workers(['NoSuchModel', 'Whole'], 1);
		assert.match(
			out.failures[0] ?? '',
			/^NoSuchModel: its worker threw: Error: no model is named NoSuchModel/
		);
		assert.equal(out.failures.length, 1);
		assert.match(out.lines[0] ?? '', /^formal: Whole: ok,/);
	});
});
