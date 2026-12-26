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

	it('the contract reads no file when it is imported', async () => {
		const readFileSync = vi.fn();
		vi.resetModules();
		vi.doMock('node:fs', async (original) => {
			const fs = await original<typeof import('node:fs')>();
			const spy = (...args: Parameters<typeof fs.readFileSync>) => {
				readFileSync(...args);
				return (fs.readFileSync as (...a: unknown[]) => unknown)(...args);
			};
			return { ...fs, default: { ...fs, readFileSync: spy }, readFileSync: spy };
		});
		const { ogygia_version } = await import('../src/contract/core-files.ts');
		expect(readFileSync).not.toHaveBeenCalled();
		expect(ogygia_version()).toBe(ogygia_version());
		expect(readFileSync).toHaveBeenCalledTimes(1);
	});
});
