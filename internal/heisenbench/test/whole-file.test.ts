import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const WHOLE = fileURLToPath(new URL('../src/whole-file.ts', import.meta.url));
const LINES = 200_000;
const TEXT = `${'export const x = 1;\n'.repeat(LINES)}export const fail = 2;\n`;

test('a bench process never reads a macro mirror file half written while another process writes it', async () => {
	const dir = mkdtempSync(join(tmpdir(), 'og-whole-'));
	const path = join(dir, 'frame-store.ts');
	const writer = spawn(
		process.execPath,
		[
			'--input-type=module',
			'-e',
			`const { write_whole } = await import(${JSON.stringify(WHOLE)});
			const text = 'export const x = 1;\\n'.repeat(${LINES}) + 'export const fail = 2;\\n';
			const until = Date.now() + 3000;
			while (Date.now() < until) write_whole(${JSON.stringify(path)}, text);`
		],
		{ stdio: 'inherit' }
	);
	try {
		const until = Date.now() + 2500;
		let reads = 0;
		let torn = 0;
		while (Date.now() < until) {
			if (!existsSync(path)) continue;
			let read: string;
			try {
				read = readFileSync(path, 'utf8');
			} catch {
				continue;
			}
			reads++;
			if (read.length !== TEXT.length) torn++;
		}
		assert.ok(reads > 0, 'the reader never saw the file');
		assert.equal(torn, 0, `${torn} of ${reads} reads saw a half-written file`);
	} finally {
		writer.kill();
		rmSync(dir, { recursive: true, force: true });
	}
});
