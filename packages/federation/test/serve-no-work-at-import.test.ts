import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
	vi.restoreAllMocks();
	vi.resetModules();
});

describe('importing the federation server draws nothing', () => {
	it('serve.ts draws no random number when it is imported', async () => {
		const random = vi.spyOn(Math, 'random');
		vi.resetModules();
		await import('../src/serve.ts');
		expect(random).not.toHaveBeenCalled();
	});
});
