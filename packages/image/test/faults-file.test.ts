import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { READ_FAULTS, write_faults } from './faults-file.ts';
import { remove_dir } from './remove-dir.ts';

const WRITING_MS = 2000;
const PAD = 'x'.repeat(256 * 1024);

const POLL = `
	const fs = require('node:fs');
	const read = () => ${READ_FAULTS};
	process.stdout.write('ready\\n');
	for (;;) {
		let faults;
		try {
			faults = read();
		} catch (e) {
			process.stdout.write('torn: ' + e.message + '\\n');
			process.exit(1);
		}
		if (faults.stop) process.exit(0);
	}
`;

let dir = '';

afterEach(() => {
	if (dir) remove_dir(dir);
});

test('a poll of faults.json while the test writes new faults reads the old faults or the new ones, never part of a file', async () => {
	dir = fs.mkdtempSync(path.join(os.tmpdir(), 'og-image-faults-'));
	write_faults(dir, { n: 0, pad: PAD });
	const poll = spawn(process.execPath, ['-e', POLL], {
		cwd: dir,
		stdio: ['ignore', 'pipe', 'inherit']
	});
	let out = '';
	const ready = new Promise<void>((resolve) =>
		poll.stdout.on('data', (chunk: Buffer) => {
			out += chunk.toString();
			if (out.includes('ready\n')) resolve();
		})
	);
	const ended = new Promise<number | null>((resolve) => poll.on('exit', resolve));
	await ready;
	const until = Date.now() + WRITING_MS;
	for (let n = 1; Date.now() < until && poll.exitCode === null; n++)
		write_faults(dir, { n, pad: PAD });
	write_faults(dir, { stop: true });
	const code = await ended;
	expect(out.replace('ready\n', '')).toBe('');
	expect(code).toBe(0);
});
