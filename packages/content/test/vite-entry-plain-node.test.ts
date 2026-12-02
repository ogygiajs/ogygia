// A vite.config loads `@ogygia/content/vite` in plain Node, before any Svelte plugin runs: nothing it
// reaches may import a `.svelte` file (core's main entry does), or the app's config fails to load.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ENTRY = fileURLToPath(new URL('../src/vite/index.ts', import.meta.url));

describe('the vite entry', () => {
	it('loads in plain Node, as a vite.config loads it', () => {
		const out = execFileSync(
			process.execPath,
			[
				'--input-type=module',
				'-e',
				`await import(${JSON.stringify(ENTRY)}); console.log('loaded');`
			],
			{ stdio: ['ignore', 'pipe', 'pipe'] }
		).toString();
		expect(out.trim()).toBe('loaded');
	});
});
