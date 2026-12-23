import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readlinkSync } from 'node:fs';
import { join } from 'node:path';
import { heisenbench_dir, link_heisenbench, REPO_ROOT } from '../src/heisenbench.ts';

const HEISENBENCH = new URL('../src/heisenbench.ts', import.meta.url).href;
const LINK = join(REPO_ROOT, 'node_modules', '@bench', 'heisenbench');

/** How a linking process ended: its exit code and what it said. */
interface Ended {
	code: number | null;
	said: string;
}

/** Runs `link_heisenbench(dir)` `times` times in one new process, once the clock reaches `start`. */
function linker(dir: string, times: number, start: number): Promise<Ended> {
	return new Promise((done) => {
		const child = spawn(
			process.execPath,
			[
				'--input-type=module',
				'--eval',
				`const { link_heisenbench } = await import(${JSON.stringify(HEISENBENCH)});
				while (Date.now() < ${start});
				for (let i = 0; i < ${times}; i++) link_heisenbench(${JSON.stringify(dir)});`
			],
			{ stdio: ['ignore', 'pipe', 'pipe'] }
		);
		let said = '';
		child.stdout.on('data', (chunk) => (said += chunk));
		child.stderr.on('data', (chunk) => (said += chunk));
		child.on('close', (code) => done({ code, said }));
	});
}

test('processes linking heisenbench at the same moment all succeed and the link points at it', async () => {
	const dir = heisenbench_dir();
	link_heisenbench(dir);
	const start = Date.now() + 1500;
	const ended = await Promise.all(Array.from({ length: 8 }, () => linker(dir, 200, start)));
	const failed = ended.filter((e) => e.code !== 0);
	assert.deepEqual(
		failed.map((e) => e.said.split('\n').find((line) => /Error/.test(line))),
		[],
		`${failed.length} of ${ended.length} linking processes failed`
	);
	assert.equal(join(LINK, '..', readlinkSync(LINK)), dir);
});
