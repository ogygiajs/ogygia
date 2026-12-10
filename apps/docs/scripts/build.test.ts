// The docs build's log lines (./build.ts, #2428): a docs build that stops always says why, in the
// build log, so a failed Cloudflare build is never a log with nothing past its first line.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { elapsed, exit_line, gb, memory_text } from './build.ts';

const G = 1024 ** 3;
const BEFORE = { current: 1 * G, limit: 8 * G, peak: 1 * G, oom_kills: 0 };

test('a finished build says how long it took and how much memory it peaked at', () => {
	assert.equal(
		exit_line(
			0,
			null,
			BEFORE,
			{ current: 2 * G, limit: 8 * G, peak: 4.5 * G, oom_kills: 0 },
			65_000
		),
		'[docs build] done after 1m05s, memory 2.0 GB of 8.0 GB, peak 4.5 GB'
	);
});

test('a build the host killed for memory says so, with the peak and the limit', () => {
	const line = exit_line(
		null,
		'SIGKILL',
		BEFORE,
		{ current: 7.9 * G, limit: 8 * G, peak: 8 * G, oom_kills: 1 },
		238_000
	);
	assert.match(line, /^\[docs build\] failed after 3m58s, memory 7\.9 GB of 8\.0 GB, peak 8\.0 GB/);
	assert.match(line, /ran out of memory .*1 out-of-memory kill\)$/);
});

test('an out-of-memory kill counts only the kills during this build', () => {
	const line = exit_line(137, null, { ...BEFORE, oom_kills: 2 }, { ...BEFORE, oom_kills: 2 }, 1000);
	assert.doesNotMatch(line, /ran out of memory/);
	assert.match(line, /killed by SIGKILL with no out-of-memory kill recorded/);
});

test('a build that failed on its own points at its error above', () => {
	assert.match(
		exit_line(1, null, BEFORE, BEFORE, 5000),
		/exited with code 1 \(its error is above\)$/
	);
	assert.match(exit_line(null, 'SIGTERM', BEFORE, BEFORE, 5000), /stopped by SIGTERM$/);
});

test('memory the host does not expose prints as unknown, never as zero', () => {
	assert.equal(memory_text({}), 'memory ? of ?');
	assert.equal(gb(undefined), '?');
	assert.equal(elapsed(0), '0m00s');
});

test('the docs build script runs vite through the logging wrapper', () => {
	const json = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
	assert.equal(json.scripts.build, 'node scripts/build.ts');
	assert.match(json.scripts.check, /scripts\/build\.test\.ts/);
});
