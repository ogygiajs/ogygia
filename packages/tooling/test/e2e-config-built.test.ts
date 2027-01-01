// The built e2e suite config (dist/e2e/config.js): the scripts it runs are on disk.
import { existsSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';

type Server = { command: string; env: Record<string, string> };

afterEach(() => vi.unstubAllEnvs());

// @why the first import of the built config loads @playwright/test cold: 0.4 s warm, 5.3 s right after a build on an idle machine (test: test/e2e-config-built.test.ts › the built config runs scripts that are on disk: its build and its serve wrapper)
it(
	'the built config runs scripts that are on disk: its build and its serve wrapper',
	{ timeout: 60_000 },
	async () => {
		vi.stubEnv('E2E_PORT_OFFSET', '');
		const built = (await import(
			new URL('../dist/e2e/config.js', import.meta.url).href
		)) as typeof import('../src/e2e/config.ts');
		const served = built.suite({ port: 4100, serve: '/apps/x' }).webServer as Server;
		const script = (command: string) => command.split(' ')[1]!;
		expect(existsSync(script(served.command))).toBe(true);
		expect(existsSync(script(served.env.OGYGIA_E2E_SERVE_COMMAND!))).toBe(true);
		expect(existsSync(built.suite({ port: 4100, build: '/apps/x' }).globalSetup as string)).toBe(
			true
		);
	}
);
