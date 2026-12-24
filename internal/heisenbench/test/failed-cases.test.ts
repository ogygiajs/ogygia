// A BENCH CASE THAT THROWS FAILS THE GATE (#1869): Heisenbench prints FAILED for it and writes its
// error into the report, but the gate read only which functions ran, so a case that threw for weeks
// left its code unmeasured and nothing went red. The gate lists every case that threw and fails.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	error_of,
	failed_cases,
	failed_cases_md,
	no_report_md,
	type NoReport
} from '../src/failed-cases.ts';
import { dedent } from '../../../packages/core/src/contract/dedent.ts';

const report = (cases: { name: string; file: string; error?: string }[]) => ({ cases });

test('a case with an error in its report is a failed case; the others are not', () => {
	const failed = failed_cases([
		report([
			{ name: 'ok', file: 'packages/a/bench/a.bench.ts' },
			{ name: 'threw', file: 'packages/a/bench/a.bench.ts', error: 'boom' }
		]),
		report([{ name: 'also', file: 'packages/b/bench/b.bench.ts', error: 'down' }])
	]);
	assert.deepEqual(failed, [
		{ name: 'threw', file: 'packages/a/bench/a.bench.ts', error: 'boom' },
		{ name: 'also', file: 'packages/b/bench/b.bench.ts', error: 'down' }
	]);
});

test('no failed case writes nothing to the gate', () => {
	assert.equal(failed_cases_md([]), '');
	assert.deepEqual(failed_cases([report([{ name: 'ok', file: 'f' }]), {}]), []);
});

test("the gate's text names each failed case, its file and its error's first line", () => {
	const md = failed_cases_md([{ name: 'threw', file: 'f.bench.ts', error: 'boom\n  at x' }]);
	assert.match(md, /1 bench case threw/);
	assert.match(md, /`f\.bench\.ts` › threw: boom$/m);
	assert.doesNotMatch(md, /at x/);
});

test("a run's error is the last Error line of its log, past Node's version line", () => {
	const log = `${dedent`
		counting…
		Error: first
		    at a
		TypeError [ERR_X]: second
		    at b

		Node.js v26.4.0
	`}\n`;
	assert.equal(error_of(log), 'TypeError [ERR_X]: second');
});

test('a log with no Error line gives its last line; an empty log gives nothing', () => {
	const log = dedent`
		one
		killed

		Node.js v26.4.0
	`;
	assert.equal(error_of(log), 'killed');
	assert.equal(error_of(''), '');
});

const missing = (file: string, error = 'Error: boom'): NoReport => ({
	file,
	status: 1,
	error,
	log: `logs/${file}.log`
});

test("the gate's text names each bench file with no report, its exit, its error and its log", () => {
	assert.equal(no_report_md([]), '');
	const one = no_report_md([missing('a.bench.ts')]);
	assert.match(one, /\*\*1 bench file wrote no report\.\*\* What it runs counts as not run/);
	assert.match(one, /fix it so it runs to the end/);
	assert.match(
		one,
		/^- `a\.bench\.ts` \(exited 1\): Error: boom; its log: `logs\/a\.bench\.ts\.log`$/m
	);
});

test('a bench file with no report and no error says no error was printed; two are counted as two', () => {
	const md = no_report_md([missing('a.bench.ts', ''), missing('b.bench.ts')]);
	assert.match(md, /\*\*2 bench files wrote no report\.\*\* What they run count as not run/);
	assert.match(md, /fix each so it runs to the end/);
	assert.match(md, /`a\.bench\.ts` \(exited 1\): no error printed;/);
	assert.match(md, /`b\.bench\.ts` \(exited 1\): Error: boom;/);
});
