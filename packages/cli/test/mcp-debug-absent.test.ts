import { expect, it, vi } from 'vitest';
import { dispatch_tool } from '../src/mcp.ts';

const closed = vi.hoisted(() => ({ count: 0 }));

vi.mock('playwright', () => ({
	chromium: {
		launch: async () => ({
			newPage: async () => ({
				goto: async () => null,
				evaluate: async () => false,
				addInitScript: async () => {}
			}),
			close: async () => {
				closed.count++;
			}
		})
	}
}));

it('ogygia_debug on a page without devtools says so with the coded message, and closes the browser', async () => {
	const out = await dispatch_tool('ogygia_debug', { url: 'http://app.test/' });
	const said = out.content.map((c) => c.text).join('\n');
	expect(out.isError).toBe(true);
	expect(said).toContain('http://app.test/: ');
	expect(said).toContain('https://ogygiajs.dev/e/testing_devtools_absent');
	expect(closed.count).toBe(1);
});
