// KIT'S ENV MODULE THAT DOES NOT LOAD (KIT-PUBLIC-ENV, #2212): the page's code waits for `_app/env.js`
// once; when it fails the code runs, a module that reads the env reads it empty, and it is said once.
// Kit's module runs once and keeps what it read, so a later success changes nothing in this document:
// the next page needs another one. Its own file: a module that failed stays in this frame's module map.
import { afterEach, expect, vi } from 'vitest';
import { commands } from 'vitest/browser';
import { PLAYWRIGHT, it_with_network_routes } from './_browsers.ts';
import { app_code, hold_open_page, page_env } from '../../src/runtime/kit-env-first.ts';
import { import_file } from '../../src/runtime/import-again.ts';
import { code_url_or_refuse } from '../../src/runtime/code-origins.ts';
import { kit_env_slot } from '../../src/kit-env-served.ts';
import { link_boot } from '../../src/runtime/boot-link.ts';
import { init } from '../../src/runtime/lazy-link.ts';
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
const load = () =>
	app_code(() => import_file<{ env: Record<string, unknown> }>(code_url_or_refuse(ISLAND)));

afterEach(async () => {
	vi.restoreAllMocks();
	if (PLAYWRIGHT) await commands.keep_downloads(ENV);
});

it_with_network_routes(
	"a prerendered page whose env module does not load: its regions run, one that reads the env reads it empty, it is said once, and no later success changes this document's env: the next page needs another",
	async () => {
		await commands.drop_downloads(ENV, 10);
		init(link_boot());
		const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const unhandled: unknown[] = [];
		const on = (e: PromiseRejectionEvent) => void unhandled.push(e.reason);
		window.addEventListener('unhandledrejection', on);
		const runtime = document.createElement('script');
		runtime.type = 'application/x-runtime-stand-in';
		runtime.setAttribute('data-ogygia-runtime', '');
		runtime.setAttribute('data-og-mark', MARK);
		const ask = document.createElement('script');
		ask.type = 'application/ogygia-env-served';
		ask.setAttribute('data-og-mark', MARK);
		ask.textContent = FIXTURE_BUILD;
		document.head.prepend(runtime, ask);

		// a prefetch of the page says nothing: the page is not open, and the visit may never happen
		expect(await page_env(document, false)).toBe(false);
		expect(said).not.toHaveBeenCalled();

		hold_open_page();
		expect((await load()).env).toEqual({});
		const of_env = () => said.mock.calls.filter((c) => c.join(' ').includes('kit_env_missing'));
		expect(of_env()).toHaveLength(1);
		expect(of_env().join(' ')).toContain('is prerendered');

		await commands.keep_downloads(ENV);
		expect(page_env(document, true)).toBe(false);
		expect((await load()).env).toEqual({});
		expect(kit_env_slot(FIXTURE_BUILD).read).toBe(false);
		expect(of_env()).toHaveLength(1);
		expect(unhandled).toEqual([]);
		window.removeEventListener('unhandledrejection', on);
	}
);
