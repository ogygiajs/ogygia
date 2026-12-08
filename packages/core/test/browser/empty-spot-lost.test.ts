// The viewport watch loads what places an empty region only when it meets one
// (runtime/empty-spot.ts). Its own file: the chunk's failed download stays in this frame's module map.
import { afterEach, expect } from 'vitest';
import { commands } from 'vitest/browser';
import { PLAYWRIGHT, it_with_network_routes } from './_browsers.ts';

declare module 'vitest/browser' {
	interface BrowserCommands {
		drop_downloads(path: string, times: number): Promise<void>;
		keep_downloads(path: string): Promise<void>;
	}
}

const SPOT = '/src/runtime/empty-spot.ts';

afterEach(async () => {
	if (PLAYWRIGHT) await commands.keep_downloads(SPOT);
});

it_with_network_routes(
	'an empty region whose placing chunk does not load wakes, and leaves nothing unhandled',
	async () => {
		await commands.drop_downloads(SPOT, 10);
		const unhandled: unknown[] = [];
		const on = (e: PromiseRejectionEvent) => void unhandled.push(e.reason);
		window.addEventListener('unhandledrejection', on);
		const root = document.createElement('div');
		try {
			const { once_on_screen } = await import('../../src/runtime/viewport.ts');
			root.innerHTML = `<div style="height: ${innerHeight * 3}px"></div><div><ogygia-region style="display:contents"></ogygia-region></div>`;
			document.body.prepend(root);
			let fired = 0;
			once_on_screen(root.querySelector('ogygia-region')!, '0px', () => fired++);
			await expect.poll(() => fired, { timeout: 5_000 }).toBe(1);
			await new Promise((r) => setTimeout(r, 50));
			expect(unhandled).toEqual([]);
		} finally {
			root.remove();
			window.removeEventListener('unhandledrejection', on);
		}
	}
);
