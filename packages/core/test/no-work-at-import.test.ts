// A model checker loads a module and re-runs it from a fixed seed: a module that reads a file or
// draws random bytes while it loads cannot be loaded that way (anumana v8).
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
	vi.doUnmock('node:fs');
	vi.doUnmock('node:crypto');
	vi.resetModules();
});

describe('importing core draws and reads nothing', () => {
	it('the plugin test harness draws no random bytes when it is imported', async () => {
		const randomBytes = vi.fn((n: number) => Buffer.alloc(n, 1));
		vi.resetModules();
		vi.doMock('node:crypto', async (original) => ({
			...(await original<typeof import('node:crypto')>()),
			randomBytes
		}));
		const { startPlugin } = await import('../src/plugin/testing.ts');
		expect(randomBytes).not.toHaveBeenCalled();
		startPlugin({});
		startPlugin({});
		expect(randomBytes).toHaveBeenCalledTimes(1);
	});

	it('the contract calls nothing of the file system when it is imported', async () => {
		const calls: string[] = [];
		vi.resetModules();
		vi.doMock('node:fs', async (original) => {
			const fs = await original<typeof import('node:fs')>();
			const spied: Record<string, unknown> = {};
			for (const [name, value] of Object.entries(fs)) {
				spied[name] =
					typeof value === 'function'
						? (...args: unknown[]) => {
								calls.push(name);
								return (value as (...a: unknown[]) => unknown)(...args);
							}
						: value;
			}
			return { ...spied, default: spied };
		});
		await import('../src/contract/index.ts');
		expect(calls).toEqual([]);
	});
});
