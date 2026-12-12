import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { MODELS } from '../src/models.ts';
import {
	check_in_workers,
	check_models,
	formal_modules,
	longest_first,
	settle_traces,
	type Outcome
} from '../src/run.ts';

/** `out`, with each line's time taken out: the one part of it that differs run to run. */
const timeless = (out: Outcome) => ({
	...out,
	lines: out.lines.map((line) => line.replace(/\(\d+ ms\)/, '(ms)'))
});

const fixture = (file: string) => new URL(`./fixtures/${file}`, import.meta.url);

describe('pnpm formal in workers', () => {
	it('gives the same outcome as one check of the models on one thread, in the order named, though they are checked longest first, however many run at once', async () => {
		const names = ['Whole', 'Moves'];
		assert.deepEqual(longest_first(names), [1, 0], 'checked in another order than named');
		const alone = check_models(
			names.map((name) => MODELS.find((m) => m.name === name)!),
			formal_modules()
		);
		assert.ok(alone.traces.size > 0);
		for (const threads of [1, 2]) {
			const run = await check_in_workers(names, { threads });
			assert.deepEqual(run.lost, []);
			assert.deepEqual(timeless(run.out), timeless(alone));
		}
	});

	it('fails a model whose worker throws, by its name, and checks the models after it', async () => {
		const { out, lost } = await check_in_workers(['NoSuchModel', 'Whole'], { threads: 1 });
		assert.match(
			out.failures[0] ?? '',
			/^NoSuchModel: its worker threw: Error: no model is named NoSuchModel/
		);
		assert.equal(out.failures.length, 1);
		assert.deepEqual(lost, ['NoSuchModel']);
		assert.match(out.lines[0] ?? '', /^formal: Whole: ok,/);
	});

	it('fails a model whose worker exits before it answers, by its name, without waiting on it', async () => {
		const { out, lost } = await check_in_workers(['Whole'], {
			worker: fixture('exits-worker.ts')
		});
		assert.deepEqual(out.failures, ['Whole: its worker ended (exit code 3) before it answered']);
		assert.deepEqual(lost, ['Whole']);
	});

	it('fails a model whose worker crashes before it answers, by its name, without waiting on it', async () => {
		const { out, lost } = await check_in_workers(['Whole'], {
			worker: fixture('crashes-worker.ts')
		});
		assert.match(out.failures[0] ?? '', /^Whole: its worker died: Error: crashed on start/);
		assert.equal(out.failures.length, 1);
		assert.deepEqual(lost, ['Whole']);
	});

	it('fails a model whose worker could not start, by its name', async () => {
		const { out, lost } = await check_in_workers(['Whole'], {
			worker: new URL('https://example.com/worker.ts')
		});
		assert.match(out.failures[0] ?? '', /^Whole: its worker could not start: /);
		assert.equal(out.failures.length, 1);
		assert.deepEqual(lost, ['Whole']);
	});

	it('fails a model whose worker never answers once its time limit passes, by its name, and stops that worker', async () => {
		const started = performance.now();
		const { out, lost } = await check_in_workers(['Whole'], {
			worker: fixture('silent-worker.ts'),
			limit_ms: 200
		});
		assert.deepEqual(out.failures, ['Whole: its worker gave no answer within 0.2 s']);
		assert.deepEqual(lost, ['Whole']);
		assert.ok(performance.now() - started < 10_000);
	});

	it('refuses a list that names a model twice', async () => {
		await assert.rejects(check_in_workers(['Whole', 'Moves', 'Whole']), /Whole is named twice/);
	});
});

describe('the traces folder after a run', () => {
	const folder = () => {
		const dir = join(mkdtempSync(join(tmpdir(), 'ogygia-formal-traces-')), 'traces');
		mkdirSync(dir);
		writeFileSync(join(dir, 'Kept.tla'), 'committed');
		writeFileSync(join(dir, 'Gone.tla'), 'stale');
		return dir;
	};

	it('holds the run’s traces and no stale ones when every model answered', () => {
		const dir = folder();
		settle_traces(dir, { traces: new Map([['Kept.tla', 'new']]), lost: [] });
		assert.deepEqual(readdirSync(dir), ['Kept.tla']);
		assert.equal(readFileSync(join(dir, 'Kept.tla'), 'utf8'), 'new');
	});

	it('is left as it was when a model’s worker was lost, so no committed trace is deleted', () => {
		const dir = folder();
		settle_traces(dir, { traces: new Map([['Other.tla', 'new']]), lost: ['Kept'] });
		assert.deepEqual(readdirSync(dir).sort(), ['Gone.tla', 'Kept.tla']);
		assert.equal(readFileSync(join(dir, 'Kept.tla'), 'utf8'), 'committed');
	});
});
