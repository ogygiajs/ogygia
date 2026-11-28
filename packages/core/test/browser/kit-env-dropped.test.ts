// ONE DROPPED DOWNLOAD OF env.js (KIT-PUBLIC-ENV, #2212): a browser keeps a failed module for the life
// of the page, so the second ask has a URL of its own. Its own file: the load is this frame's one.
import { afterEach, expect, vi } from 'vitest';
import { commands } from 'vitest/browser';
import { PLAYWRIGHT, it_with_network_routes } from './_browsers.ts';
import { app_code, hold_open_page } from '../../src/runtime/kit-env-first.ts';
import { import_file } from '../../src/runtime/import-again.ts';
import { code_url_or_refuse } from '../../src/runtime/code-origins.ts';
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
const MARK = '7'.repeat(24);

afterEach(async () => {
	vi.restoreAllMocks();
	if (PLAYWRIGHT) await commands.keep_downloads(ENV);
});

it_with_network_routes(
	'an env.js whose first download is dropped is asked for again at once: the page reads it, and nothing is said',
	async () => {
		await commands.drop_downloads(ENV, 1);
		init(link_boot());
		const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const page = document.createElement('template');
		page.innerHTML = `<script type="x" data-ogygia-runtime data-og-mark="${MARK}"></script><script type="application/ogygia-env-served" data-og-mark="${MARK}">${FIXTURE_BUILD}</script>`;
		const placed = [...page.content.children];
		document.head.prepend(...placed);
		try {
			hold_open_page();
			const island = await app_code(() =>
				import_file<{ env: Record<string, unknown> }>(code_url_or_refuse(`${ISLAND}?dropped`))
			);
			expect(island.env).toEqual({ PUBLIC_REGION: 'deployed' });
			expect(said.mock.calls.flat().join(' ')).not.toContain('kit_env_missing');
		} finally {
			for (const el of placed) el.remove();
		}
	}
);
