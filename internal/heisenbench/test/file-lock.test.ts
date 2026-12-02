import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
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

test('a live holder keeps the lock: a try fails and a wait runs out', () => {
	const path = lock_path();
	const holder = new FileLock(path);
	holder.acquire();
	assert.equal(new FileLock(path).try_acquire(), false);
	assert.throws(() => new FileLock(path, { wait_ms: 50, poll_ms: 5 }).acquire(), /waited 50 ms/);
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
