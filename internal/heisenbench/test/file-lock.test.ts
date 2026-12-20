import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	rmSync,
	symlinkSync,
	writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FileLock } from '../src/file-lock.ts';

const FILE_LOCK = new URL('../src/file-lock.ts', import.meta.url).href;

/** A lock path in a new temporary directory, removed when the tests end. */
function lock_path(): string {
	const dir = mkdtempSync(join(tmpdir(), 'og-file-lock-'));
	after(() => rmSync(dir, { recursive: true, force: true }));
	return join(dir, 'lock');
}

/** Has a process take `path` and exit without letting go: a holder that died. */
function hold_and_die(path: string): void {
	execFileSync(process.execPath, [
		'--input-type=module',
		'--eval',
		`const { FileLock } = await import(${JSON.stringify(FILE_LOCK)});
		new FileLock(${JSON.stringify(path)}).acquire();`
	]);
}

/** Writes turn 0 of `path` as held by `holder`, the way a process with that record would. */
function plant_holder(path: string, holder: string): void {
	mkdirSync(path, { recursive: true });
	writeFileSync(join(path, '0.held'), `${holder}\n`);
}

/** The turn files in `path`: what a waiter reads to find the newest turn. */
function turn_files(path: string): string[] {
	return readdirSync(path).filter((name) => /^\d+\.(held|free)$/.test(name));
}

test('a live holder keeps the lock: a try fails and a wait runs out', () => {
	const path = lock_path();
	plant_holder(path, String(process.ppid));
	assert.equal(new FileLock(path).try_acquire(), false);
	assert.throws(() => new FileLock(path, { wait_ms: 50, poll_ms: 5 }).acquire(), /waited 50 ms/);
});

test('a holder released in this process lets the next one in', () => {
	const path = lock_path();
	const holder = new FileLock(path);
	holder.acquire();
	assert.equal(new FileLock(path).try_acquire(), false);
	holder.release();
	assert.equal(new FileLock(path).try_acquire(), true);
});

test('a lock whose holder died is taken over', () => {
	const path = lock_path();
	hold_and_die(path);
	const lock = new FileLock(path);
	assert.equal(lock.try_acquire(), true);
	assert.equal(new FileLock(path).try_acquire(), false);
	lock.release();
});

test('taking over a dead holder never frees or doubles a lock a live process took meanwhile', () => {
	const path = lock_path();
	hold_and_die(path);
	const live = new FileLock(path);
	const steps: string[] = [];
	const late = new FileLock(path, {
		wait_ms: 50,
		poll_ms: 5,
		step: (name) => {
			steps.push(name);
			if (steps.length === 1) assert.equal(live.try_acquire(), true);
			assert.equal(
				new FileLock(path).try_acquire(),
				false,
				`a third process took the lock after step "${name}" while a live one held it`
			);
		}
	});
	assert.throws(() => late.acquire(), /waited 50 ms/);
	assert.ok(steps.length > 0);
	assert.equal(new FileLock(path).try_acquire(), false);
	live.release();
});

test('a holder whose process id now belongs to a later process is taken over', () => {
	const path = lock_path();
	plant_holder(path, `${process.pid}:a start time this process never had`);
	assert.equal(new FileLock(path).try_acquire(), true);
});

test('a live holder whose process id was reused since a waiter last read its start time keeps the lock', () => {
	const path = lock_path();
	const pid = 999_999;
	plant_holder(path, `${pid}:first start`);
	let start = 'first start';
	let alive_calls = 0;
	const waiter = new FileLock(path, {
		wait_ms: 200,
		poll_ms: 5,
		processes: {
			alive: () => {
				alive_calls += 1;
				if (alive_calls === 2) {
					writeFileSync(join(path, '0.free'), '');
					writeFileSync(join(path, '1.held'), `${pid}:second start\n`);
					start = 'second start';
				}
				return true;
			},
			start_time: () => start
		}
	});
	assert.throws(() => waiter.acquire(), /waited 200 ms/);
	assert.ok(alive_calls > 2);
	assert.ok(!existsSync(join(path, '1.free')), "the waiter ended the live second holder's turn");
});

test('a floor file that holds no number still lets a second wait take the lock', () => {
	const path = lock_path();
	mkdirSync(path, { recursive: true });
	writeFileSync(join(path, 'floor'), 'not a number\n');
	execFileSync(
		process.execPath,
		[
			'--input-type=module',
			'--eval',
			`const { FileLock } = await import(${JSON.stringify(FILE_LOCK)});
			for (let i = 0; i < 2; i++) new FileLock(${JSON.stringify(path)}, { wait_ms: 500, poll_ms: 5 }).hold(() => {});`
		],
		{ timeout: 5_000 }
	);
});

test('a lock file from before start times, holding only a live process id, still holds', () => {
	const path = lock_path();
	plant_holder(path, String(process.pid));
	assert.equal(new FileLock(path).try_acquire(), false);
});

test('a second lock on a path this thread holds refuses at once, naming the path', () => {
	const path = lock_path();
	const holder = new FileLock(path);
	holder.acquire();
	const started = Date.now();
	assert.throws(
		() => new FileLock(path, { wait_ms: 2_000, poll_ms: 5 }).acquire(),
		(error: Error) =>
			error.message.includes(path) && /already held by another FileLock/.test(error.message)
	);
	assert.ok(Date.now() - started < 1_000, 'the refusal came without waiting');
	holder.release();
});

test('a second lock on a symlinked alias of a path this thread holds refuses at once', () => {
	const path = lock_path();
	const holder = new FileLock(path);
	holder.acquire();
	const alias = join(path, '..', 'alias');
	symlinkSync(path, alias);
	const started = Date.now();
	assert.throws(
		() => new FileLock(alias, { wait_ms: 2_000, poll_ms: 5 }).acquire(),
		/already held by another FileLock/
	);
	assert.ok(Date.now() - started < 1_000, 'the refusal came without waiting');
	holder.release();
});

test('a floor above every turn file left, as after the turn files were deleted, still lets a wait take the lock', () => {
	const path = lock_path();
	const lock = new FileLock(path);
	for (let i = 0; i < 3; i++) lock.hold(() => {});
	for (const name of turn_files(path)) rmSync(join(path, name));
	execFileSync(
		process.execPath,
		[
			'--input-type=module',
			'--eval',
			`const { FileLock } = await import(${JSON.stringify(FILE_LOCK)});
			new FileLock(${JSON.stringify(path)}, { wait_ms: 500, poll_ms: 5 }).hold(() => {});`
		],
		{ timeout: 5_000 }
	);
});

test('a take that fails after creating its turn file removes it, leaving no turn without an owner', () => {
	const path = lock_path();
	const lock = new FileLock(path, {
		step: (name) => {
			if (name === 'turn chosen') mkdirSync(join(path, 'floor'));
		}
	});
	assert.throws(() => lock.try_acquire(), { code: 'EISDIR' });
	assert.deepEqual(turn_files(path), []);
});

test('a take that fails while removing old turns ends its turn, so no one waits on it', () => {
	const path = lock_path();
	plant_holder(path, '0');
	mkdirSync(join(path, '0.free'));
	assert.throws(() => new FileLock(path).try_acquire(), { code: 'ERR_FS_EISDIR' });
	assert.ok(existsSync(join(path, '1.free')), `left ${turn_files(path).join(', ')}`);
	assert.throws(
		() => new FileLock(path, { wait_ms: 50, poll_ms: 5 }).acquire(),
		(error: Error) => !/already held by another FileLock/.test(error.message)
	);
});

test('turn files that no waiter can need are removed', () => {
	const path = lock_path();
	const lock = new FileLock(path);
	for (let i = 0; i < 50; i++) lock.hold(() => {});
	assert.ok(turn_files(path).length <= 2, `left ${turn_files(path).join(', ')}`);
});

test('a taker whose view went stale while old turns were removed never takes a removed turn', () => {
	const path = lock_path();
	new FileLock(path).hold(() => {});
	const live = new FileLock(path);
	let paused = false;
	const late = new FileLock(path, {
		step: (name) => {
			if (name !== 'turn chosen' || paused) return;
			paused = true;
			for (let i = 0; i < 3; i++) new FileLock(path).hold(() => {});
			assert.equal(live.try_acquire(), true);
		}
	});
	assert.equal(
		late.try_acquire(),
		false,
		'a stale taker took a removed turn while a live one held'
	);
	assert.ok(paused);
	live.release();
	assert.equal(late.try_acquire(), true);
	late.release();
});

test('the lock lets one process in at a time, under contention from several', async () => {
	const path = lock_path();
	const log = join(path, '..', 'log');
	writeFileSync(log, '');
	const worker = `const { FileLock } = await import(${JSON.stringify(FILE_LOCK)});
		const { appendFileSync, rmSync, writeFileSync } = await import('node:fs');
		const inside = ${JSON.stringify(join(path, '..', 'inside'))};
		const lock = new FileLock(${JSON.stringify(path)}, { wait_ms: 30_000, poll_ms: 1 });
		for (let i = 0; i < 25; i++)
			lock.hold(() => {
				writeFileSync(inside, '', { flag: 'wx' });
				appendFileSync(${JSON.stringify(log)}, process.pid + '\\n');
				rmSync(inside);
			});`;
	const runs = await Promise.all(
		Array.from(
			{ length: 4 },
			() =>
				new Promise<{ code: number | null; said: string }>((done) => {
					const child = spawn(process.execPath, ['--input-type=module', '--eval', worker]);
					let said = '';
					child.stderr.on('data', (chunk) => (said += chunk));
					child.on('close', (code) => done({ code, said }));
				})
		)
	);
	for (const run of runs) assert.equal(run.code, 0, run.said);
	assert.equal(readFileSync(log, 'utf8').trim().split('\n').length, 100);
	assert.ok(turn_files(path).length <= 2, `left ${turn_files(path).join(', ')}`);
});
