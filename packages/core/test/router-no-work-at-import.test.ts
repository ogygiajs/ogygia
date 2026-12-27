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

	it('each router history draws its document id once, at its first lookup, and keeps it', async () => {
		const random = vi.spyOn(Math, 'random').mockReturnValueOnce(0.5).mockReturnValueOnce(0.25);
		vi.resetModules();
		const { RouterHistory } = await import('../src/runtime/router.ts');
		const first = new RouterHistory();
		const second = new RouterHistory();
		expect(random).not.toHaveBeenCalled();
		expect(first.find({ ogygia: 'i.1' })).toBeNull();
		expect(random).toHaveBeenCalledTimes(1);
		expect(first.find({ ogygia: 'i.2' })).toBeNull();
		expect(first.find({ ogygia: 'x.1' })).toBe('foreign');
		expect(random).toHaveBeenCalledTimes(1);
		expect(second.find({ ogygia: 'i.1' })).toBe('foreign');
		expect(random).toHaveBeenCalledTimes(2);
		expect(second.find({ ogygia: '9.1' })).toBeNull();
		expect(random).toHaveBeenCalledTimes(2);
	});
});
