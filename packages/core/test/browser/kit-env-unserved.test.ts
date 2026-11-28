// KIT'S ENV MODULE THAT DOES NOT LOAD (KIT-PUBLIC-ENV, #2212): the page's code waits for `_app/env.js`
// once; when it fails the code runs, a module that reads the env reads the values the page was built
// with, and it is said once. Kit's module runs once and keeps what it read, so a later success changes
// nothing in this document: a page with a newer env needs another one. Its own file: a module that
// failed stays in this frame's module map.
import { afterEach, expect, vi } from 'vitest';
import { stringify } from 'devalue';
import { commands } from 'vitest/browser';
import { PLAYWRIGHT, it_with_network_routes } from './_browsers.ts';
import { app_code, hold_open_page, page_env } from '../../src/runtime/kit-env-first.ts';
import { import_file } from '../../src/runtime/import-again.ts';
import { code_url_or_refuse } from '../../src/runtime/code-origins.ts';
import { link_boot } from '../../src/runtime/boot-link.ts';
import { init } from '../../src/runtime/lazy-link.ts';
import { env_read } from '../_stubs/boot.kit-env.ts';
import { FIXTURE_BUILD } from '../_stubs/server.kit-env.ts';

declare module 'vitest/browser' {
	interface BrowserCommands {
		drop_downloads(path: string, times: number): Promise<void>;
		keep_downloads(path: string): Promise<void>;
	}
}

const ENV = '/test/browser/fixtures/kit-app/env.js';
const ISLAND = '/test/browser/fixtures/reads-kit-env.ts';
const MARK = 'e'.repeat(24);
const BUILT = { PUBLIC_REGION: 'built' };
const CHANNEL = `<script type="application/ogygia-env" data-og-mark="${MARK}">${stringify({ build: FIXTURE_BUILD, env: BUILT })}</script>`;
const ASK = `<script type="application/ogygia-env-served" data-og-mark="${MARK}">${FIXTURE_BUILD}</script>`;
const RUNTIME = `<script type="x" data-ogygia-runtime data-og-mark="${MARK}"></script>`;
const parsed = (html: string) => new DOMParser().parseFromString(RUNTIME + html, 'text/html');
const load = () =>
	app_code(() => import_file<{ env: Record<string, unknown> }>(code_url_or_refuse(ISLAND)));

afterEach(async () => {
	vi.restoreAllMocks();
	if (PLAYWRIGHT) await commands.keep_downloads(ENV);
});

it_with_network_routes(
	"a prerendered page whose env module does not load: its regions run, one that reads the env reads the build's values, it is said once, and no later success changes this document's env: a page with a newer one needs another",
	async () => {
		await commands.drop_downloads(ENV, 20);
		init(link_boot());
		const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const unhandled: unknown[] = [];
		const on = (e: PromiseRejectionEvent) => void unhandled.push(e.reason);
		window.addEventListener('unhandledrejection', on);

		// a prefetch of the page says nothing: the page is not open, and the visit may never happen
		expect(await page_env(parsed(ASK), false)).toBe(false);
		expect(said).not.toHaveBeenCalled();

		const page = document.createElement('template');
		page.innerHTML = RUNTIME + CHANNEL + ASK;
		document.head.prepend(...page.content.children);
		hold_open_page();
		expect((await load()).env).toEqual(BUILT);
		const of_env = () => said.mock.calls.filter((c) => c.join(' ').includes('kit_env_missing'));
		await expect.poll(of_env).toHaveLength(1);
		expect(of_env().join(' ')).toContain('is prerendered');
		expect(env_read()).toBe('built');

		// nothing newer to read yet: another prerendered page is swapped in, one the server renders now
		// is not, and one with no env is neither
		expect(await page_env(parsed(CHANNEL + ASK), true)).toBe(false);
		expect(page_env(parsed(CHANNEL), true)).toBe(false);
		expect(page_env(parsed(''), true)).toBe(null);

		await commands.keep_downloads(ENV);
		const again = parsed(CHANNEL + ASK);
		await expect.poll(() => page_env(again, true), { timeout: 5_000 }).toBe(false);
		expect((await load()).env).toEqual(BUILT);
		expect(of_env()).toHaveLength(1);
		expect(unhandled).toEqual([]);
		window.removeEventListener('unhandledrejection', on);
	}
);
