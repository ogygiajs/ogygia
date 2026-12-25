import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { expect, it } from 'vitest';

const ROOT = path.join(import.meta.dirname, '..');

it('the messages module loads in plain Node, where import.meta.env is undefined', () => {
	const res = spawnSync(
		process.execPath,
		['--input-type=module', '-e', `await import('./src/messages.ts'); console.log('loaded')`],
		{ encoding: 'utf8', cwd: ROOT, env: { ...process.env, NODE_OPTIONS: '' } }
	);
	expect(res.stderr).toBe('');
	expect(res.stdout.trim()).toBe('loaded');
});
