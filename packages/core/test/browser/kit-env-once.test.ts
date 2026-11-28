// KIT'S ENV MODULE THAT HANGS IS WAITED FOR ONCE (KIT-PUBLIC-ENV, #2212): a router navigation to a
// prerendered page waits for the app's `env.js`, and the wait is the document's, not the
// navigation's. Once it is spent, no later page of this document waits; what arrives late still counts
// for the pages after it. Its own file: the load is this frame's one, and it is held.
import { afterEach, expect, vi } from 'vitest';
import { commands } from 'vitest/browser';
import { PLAYWRIGHT, it_with_network_routes } from './_browsers.ts';
import { app_code, page_env } from '../../src/runtime/kit-env-first.ts';
import { import_file } from '../../src/runtime/import-again.ts';
import { code_url_or_refuse } from '../../src/runtime/code-origins.ts';
import { link_boot } from '../../src/runtime/boot-link.ts';
import { init } from '../../src/runtime/lazy-link.ts';
import { FIXTURE_BUILD } from '../_stubs/server.kit-env.ts';

declare module 'vitest/browser' {
	interface BrowserCommands {
		hold_downloads(path: string): Promise<void>;
		keep_downloads(path: string): Promise<void>;
	}
}

const ENV = '/test/browser/fixtures/kit-app/env.js';
const ISLAND = '/test/browser/fixtures/reads-kit-env.ts';
const MARK = '1'.repeat(24);
const asks = (html = ''): Document =>
	new DOMParser().parseFromString(
		`<script type="x" data-ogygia-runtime data-og-mark="${MARK}"></script><script type="application/ogygia-env-served" data-og-mark="${MARK}">${FIXTURE_BUILD}</script>${html}`,
		'text/html'
	);

afterEach(async () => {
	vi.useRealTimers();
	vi.restoreAllMocks();
	if (PLAYWRIGHT) await commands.keep_downloads(ENV);
});

it_with_network_routes(
	'an env.js that hangs is waited for once: the second, third and fourth page to ask wait for nothing, and an env that comes late is there for the page after it',
	async () => {
		await commands.hold_downloads(ENV);
		init(link_boot());
		const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'Date'] });
		const first = Promise.resolve(page_env(asks(), true));
		await vi.advanceTimersByTimeAsync(10_000);
		expect(await first).toBe(false);
		for (const nth of ['second', 'third', 'fourth']) {
			const next = Promise.resolve(page_env(asks(), true));
			const waits = vi.advanceTimersByTimeAsync(9_000).then(() => 'waits');
			expect(await Promise.race([next, waits]), `the ${nth} page`).toBe(false);
			await waits;
		}
		const of_env = said.mock.calls.filter((c) => c.join(' ').includes('kit_env_missing'));
		expect(of_env, 'said once').toHaveLength(1);
		vi.useRealTimers();
		await commands.keep_downloads(ENV);
		await expect.poll(() => page_env(asks(), true), { timeout: 5_000 }).toBe(null);
		const module = await app_code(() =>
			import_file<{ env: Record<string, unknown> }>(code_url_or_refuse(`${ISLAND}?late`))
		);
		expect(module.env).toEqual({ PUBLIC_REGION: 'deployed' });
	}
);
