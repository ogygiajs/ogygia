import { expect, test, vi } from 'vitest';
import { commands } from 'vitest/browser';
import { say_took } from './formal-rig-plans.ts';

test('say_took logs ms a step beside ms a walk, the first and last hundred apart', async () => {
	const lines: string[] = [];
	const spy = vi.spyOn(commands, 'formal_rig_say').mockImplementation(async (line) => {
		lines.push(line);
	});
	try {
		const took = Array.from({ length: 200 }, (_, i) => (i < 100 ? 100 : 300));
		const steps = Array.from({ length: 200 }, () => 2);
		await say_took(took, steps);
	} finally {
		spy.mockRestore();
	}
	expect(lines).toHaveLength(1);
	expect(lines[0]).toContain('200 walks in 40.0 s');
	expect(lines[0]).toContain('200.0 ms a walk');
	expect(lines[0]).toContain('first hundred 100.0 ms, the last 300.0 ms');
	expect(lines[0]).toContain('100.0 ms/step');
	expect(lines[0]).toContain('the first hundred 50.0 ms/step, the last 150.0 ms/step');
});
