// The default `overrides().allow` opens `?og-exp` on the Vite dev server only: core's `isDevServer`,
// never `import.meta.env.DEV`, so a dev-mode build keeps it shut and every copy of the package that
// Node loads answers alike (#2694).
import type { RequestEvent } from '@sveltejs/kit';
import { afterEach, expect, test, vi } from 'vitest';
import { overrides_config } from '../src/overrides.ts';
import { dev_server } from './dev-server.ts';
import { defineFlags, overrides } from '../src/index.ts';
import { testRequest } from '../src/testing.ts';

const event = {} as RequestEvent;

afterEach(() => {
	dev_server.dev = false;
	vi.unstubAllEnvs();
});

test('a build in dev mode (import.meta.env.DEV, no dev server) keeps ?og-exp shut by default', () => {
	vi.stubEnv('DEV', true);
	dev_server.dev = false;
	expect(overrides_config({ secret: 's' }).allow(event)).toBe(false);
});

test('the Vite dev server opens ?og-exp by default', () => {
	vi.stubEnv('DEV', false);
	dev_server.dev = true;
	expect(overrides_config({ secret: 's' }).allow(event)).toBe(true);
});

test('a build in dev mode (no dev server) answers explain with null', async () => {
	vi.stubEnv('DEV', true);
	dev_server.dev = false;
	const flags = defineFlags({ id: 'gate', adapters: [overrides({ secret: 's' })] });
	const t = testRequest(flags, {});
	expect(await flags.explain(t.event, {})).toBe(null);
	await t.end();
});
