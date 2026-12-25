// A BENCH CASE THAT THROWS FAILS THE GATE (#1869): Heisenbench prints FAILED for it and writes its
// error into the report, but the gate read only which functions ran, so a case that threw for weeks
// left its code unmeasured and nothing went red. The gate lists every case that threw and fails.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	ended_of,
	error_of,
	failed_cases,
	failed_cases_md,
	no_report_md,
	report_of,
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

const missing = (
	file: string,
	problem = 'it wrote no report, and its error is Error: boom'
): NoReport => ({
	file,
	ended: 'exited 1',
	problem,
	log: `logs/${file}.log`
});

test("the gate's text names each bench file with no report it can read, how it ended, what was wrong, its log and the message's page", () => {
	assert.equal(no_report_md([]), '');
	const one = no_report_md([missing('a.bench.ts')]);
	assert.match(
		one,
		/\*\*1 bench file left no report the gate can read\.\*\* What it runs counts as not run/
	);
	assert.match(one, /fix it so it runs to the end/);
	assert.match(
		one,
		/^- \[ogygia\] the bench file a\.bench\.ts \(exited 1\) left no report the gate can read: it wrote no report, and its error is Error: boom\. Its log: logs\/a\.bench\.ts\.log$/m
	);
	assert.match(one, /^ {2}https:\/\/ogygiajs\.dev\/e\/bench_no_report\?file=a\.bench\.ts&/m);
});

test('two bench files with no report the gate can read are counted as two', () => {
	const md = no_report_md([missing('a.bench.ts'), missing('b.bench.ts')]);
	assert.match(
		md,
		/\*\*2 bench files left no report the gate can read\.\*\* What they run count as not run/
	);
	assert.match(md, /fix each so it runs to the end/);
});

test('a run ends with its exit code, the signal that killed it, or why it could not start', () => {
	assert.equal(ended_of({ code: 1, signal: null }), 'exited 1');
	assert.equal(ended_of({ code: 0, signal: null }), 'exited 0');
	assert.equal(ended_of({ code: null, signal: 'SIGKILL' }), 'killed by SIGKILL');
	assert.equal(
		ended_of({ code: null, signal: null, error: new Error('spawn x ENOENT') }),
		'could not start: spawn x ENOENT'
	);
});

const CLEAN = { code: 0, signal: null };

test('a report with cases is read; none, one that is not JSON, and one with no cases each say what is wrong', () => {
	const ok = { cases: [{ name: 'n', file: 'f' }] };
	assert.deepEqual(report_of('r.json', JSON.stringify(ok), '', CLEAN), { report: ok });
	assert.deepEqual(report_of('r.json', null, 'Error: boom\n', CLEAN), {
		problem: 'it wrote no report, and its error is Error: boom'
	});
	assert.deepEqual(report_of('r.json', null, '', CLEAN), {
		problem: 'it wrote no report, and printed no error'
	});
	assert.match(
		(report_of('r.json', '', '', CLEAN) as { problem: string }).problem,
		/^its report r\.json is not JSON \(/
	);
	assert.match(
		(report_of('r.json', '{"cases": [', '', CLEAN) as { problem: string }).problem,
		/is not JSON/
	);
	for (const text of ['{}', 'null', '[]', '{"cases": []}', '{"cases": {}}'])
		assert.deepEqual(
			report_of('r.json', text, '', CLEAN),
			{ problem: 'its report r.json has no cases' },
			text
		);
});

test('a report with cases from a run that did not exit 0 is read only when a case in it threw', () => {
	const ok = { cases: [{ name: 'n', file: 'f', error: null }] };
	const threw = { cases: [{ name: 'n', file: 'f', error: 'Error: a case threw' }] };
	const late = 'it failed though no case in its report r.json threw';
	assert.deepEqual(report_of('r.json', JSON.stringify(ok), '', { code: 0, signal: null }), {
		report: ok
	});
	assert.deepEqual(report_of('r.json', JSON.stringify(ok), '', { code: 1, signal: null }), {
		problem: late
	});
	assert.deepEqual(report_of('r.json', JSON.stringify(ok), '', { code: null, signal: 'SIGKILL' }), {
		problem: late
	});
	assert.deepEqual(report_of('r.json', JSON.stringify(threw), '', { code: 1, signal: null }), {
		report: threw
	});
});

test('a report from a run that failed with no case that threw names the error its log ends with', () => {
	const ok = JSON.stringify({ cases: [{ name: 'n', file: 'f', error: null }] });
	assert.deepEqual(
		report_of('r.json', ok, 'Error: outside any case\n', { code: 1, signal: null }),
		{
			problem:
				'it failed though no case in its report r.json threw, and its error is Error: outside any case'
		}
	);
});

test('a report with a case that is not an object with a text name and file, and an error that is text or null, says which case is malformed', () => {
	const malformed = [
		null,
		1,
		'n',
		[],
		{ name: 'n' },
		{ file: 'f' },
		{ name: 1, file: 'f' },
		{ name: 'n', file: 'f', error: 5 }
	];
	for (const c of malformed) {
		const text = JSON.stringify({ cases: [{ name: 'ok', file: 'f', error: null }, c] });
		assert.deepEqual(
			report_of('r.json', text, '', CLEAN),
			{ problem: `its report r.json has a malformed case at index 1: ${JSON.stringify(c)}` },
			text
		);
	}
	const fine = {
		cases: [
			{ name: 'n', file: 'f' },
			{ name: 'm', file: 'f', error: null }
		]
	};
	assert.deepEqual(report_of('r.json', JSON.stringify(fine), '', CLEAN), { report: fine });
});

test('a malformed case is named by its index and a short excerpt, not printed whole', () => {
	const huge = { name: 5, blob: 'x'.repeat(5_000_000) };
	const text = JSON.stringify({ cases: [{ name: 'ok', file: 'f' }, huge] });
	const got = report_of('r.json', text, '', CLEAN);
	assert.ok('problem' in got, 'the report was read');
	assert.ok(
		got.problem.startsWith(
			'its report r.json has a malformed case at index 1: {"name":5,"blob":"xxx'
		),
		got.problem.slice(0, 200)
	);
	assert.ok(got.problem.length < 400, `the problem is ${got.problem.length} characters long`);
	assert.ok(got.problem.endsWith('…'), 'the cut says it is a cut');
	// A case that fits is printed whole, with no mark of a cut.
	const small = report_of('r.json', '{"cases":[{"name":5}]}', '', CLEAN);
	assert.deepEqual(small, {
		problem: 'its report r.json has a malformed case at index 0: {"name":5}'
	});
	// The cut never leaves half of an emoji.
	const emoji = JSON.stringify({ cases: [{ name: 5, blob: '😀'.repeat(300) }] });
	const cut = report_of('r.json', emoji, '', CLEAN);
	assert.ok('problem' in cut);
	assert.doesNotMatch(
		cut.problem,
		/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/
	);
});
