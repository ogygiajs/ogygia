import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const ENV = fileURLToPath(new URL('../src/profiler/env.ts', import.meta.url));

function dev_outside_vite(node_env: string): string {
	const r = spawnSync(
		process.execPath,
		[
			'--input-type=module',
			'-e',
			`const { detect_dev } = await import(${JSON.stringify(ENV)}); process.stdout.write(String(detect_dev()));`
		],
		{ env: { ...process.env, NODE_ENV: node_env }, encoding: 'utf8' }
	);
	expect(r.stderr).toBe('');
	return r.stdout;
}

test('a server NODE_ENV=development does not make the profiler a dev server: only the build says dev (#2694)', () => {
	expect(dev_outside_vite('development')).toBe('false');
	expect(dev_outside_vite('production')).toBe('false');
});
