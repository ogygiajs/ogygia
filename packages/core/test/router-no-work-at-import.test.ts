import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
	vi.restoreAllMocks();
	vi.resetModules();
});

describe('importing the router draws nothing', () => {
	it('the router draws no random number when it is imported', async () => {
		const random = vi.spyOn(Math, 'random');
		vi.resetModules();
		const { RouterHistory } = await import('../src/runtime/router.ts');
		expect(random).not.toHaveBeenCalled();
		new RouterHistory();
		new RouterHistory();
		expect(random).not.toHaveBeenCalled();
	});
});
