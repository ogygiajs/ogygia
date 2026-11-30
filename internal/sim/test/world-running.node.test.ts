// A worker hears a throw as the run's finding only while a world runs (src/cli.ts `die_of`): the
// world says so from its making to its end. Needs the palaestra build.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { World } from '../src/world.ts';

const OUTPUT = fileURLToPath(
	new URL('../../../apps/palaestra/.svelte-kit/output', import.meta.url)
);
const built = existsSync(`${OUTPUT}/server/index.js`);

describe.skipIf(!built)('a world', () => {
	it('runs from its making to its end, and none runs after', async () => {
		expect(World.running()).toBe(false);
		const world = await World.make({ seed: 1, builds: [{ id: 'v1', output: OUTPUT }] });
		try {
			expect(World.running()).toBe(true);
		} finally {
			await world.end();
		}
		expect(World.running()).toBe(false);
	});
});
