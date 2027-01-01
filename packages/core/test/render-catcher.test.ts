import { describe, expect, it, vi } from 'vitest';

const flushes = vi.hoisted(() => ({ count: 0 }));

vi.mock('svelte', async (actual) => ({
	...(await actual<typeof import('svelte')>()),
	flushSync: () => {
		flushes.count++;
	}
}));

const { RenderCatcher } = await import('../src/runtime/render-catcher.ts');

describe('RenderCatcher', () => {
	it('flushes for a throw its boundary read and never handed on once, at the next unmount, and never again', () => {
		flushes.count = 0;
		const catcher = new RenderCatcher('entry', null);
		catcher.mounted();
		catcher.woke();
		expect(typeof catcher.failed).toBe('function');
		const unmount = catcher.unmounts(() => {});
		unmount(null);
		unmount(null);
		expect(flushes.count).toBe(1);
	});

	it('flushes for nothing at unmount when no throw reached its boundary', () => {
		flushes.count = 0;
		const catcher = new RenderCatcher('entry', null);
		catcher.mounted();
		catcher.woke();
		catcher.unmounts(() => {})(null);
		expect(flushes.count).toBe(0);
	});
});
