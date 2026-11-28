// The env reader's chunk, which the runtime loads for a prerendered page's ask (KIT-PUBLIC-ENV). Its
// own file: the chunk's failed download stays in this frame's module map.
import { afterEach, expect, vi } from 'vitest';
import { commands } from 'vitest/browser';
import { PLAYWRIGHT, it_with_network_routes } from './_browsers.ts';

declare module 'vitest/browser' {
	interface BrowserCommands {
		drop_downloads(path: string, times: number): Promise<void>;
		keep_downloads(path: string): Promise<void>;
	}
}

const READER = '/test/_stubs/boot.kit-env.ts';
const MARK = 'a'.repeat(24);

afterEach(async () => {
	vi.restoreAllMocks();
	if (PLAYWRIGHT) await commands.keep_downloads(READER);
});

it_with_network_routes(
	"a prerendered page whose env reader's chunk does not load still runs its regions, says so once, and leaves nothing unhandled",
	async () => {
		await commands.drop_downloads(READER, 10);
		const { app_code, hold_open_page, holding, page_env } =
			await import('../../src/runtime/kit-env-first.ts');
		const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const unhandled: unknown[] = [];
		const on = (e: PromiseRejectionEvent) => void unhandled.push(e.reason);
		window.addEventListener('unhandledrejection', on);
		const page = document.createElement('template');
		page.innerHTML = `<script type="x" data-ogygia-runtime data-og-mark="${MARK}"></script><script type="application/ogygia-env-served" data-og-mark="${MARK}"></script>`;
		const placed = [...page.content.children];
		document.head.prepend(...placed);
		try {
			hold_open_page();
			expect(holding()).toBe(true);
			expect(await app_code(async () => 'ran')).toBe('ran');
			expect(await page_env(document, true)).toBe(false);
			await new Promise((r) => setTimeout(r, 50));
			const of_env = said.mock.calls.filter((c) => c.join(' ').includes('kit_env_missing'));
			expect(of_env).toHaveLength(1);
			expect(unhandled).toEqual([]);
		} finally {
			for (const el of placed) el.remove();
			window.removeEventListener('unhandledrejection', on);
		}
	}
);
