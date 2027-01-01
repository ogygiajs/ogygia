// The env need's loader is its own chunk, named by the boot (runtime/boot-link.ts), loaded only when
// a region needs env. Its own file: the chunk's failed download stays in this frame's module map.
import { afterEach, expect, vi } from 'vitest';
import { commands } from 'vitest/browser';
import { PLAYWRIGHT, it_with_network_routes } from './_browsers.ts';

declare module 'vitest/browser' {
	interface BrowserCommands {
		drop_downloads(path: string, times: number): Promise<void>;
		keep_downloads(path: string): Promise<void>;
	}
}

const LOADER = '/src/runtime/env-need.ts';

afterEach(async () => {
	vi.restoreAllMocks();
	if (PLAYWRIGHT) await commands.keep_downloads(LOADER);
});

it_with_network_routes(
	"a region that needs env, whose loader's chunk does not download: the wait settles, and its island reads an empty env and says kit_env_missing",
	async () => {
		await commands.drop_downloads(LOADER, 1);
		const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const { link_boot } = await import('../../src/runtime/boot-link.ts');
		const { init } = await import('../../src/runtime/lazy-link.ts');
		init(link_boot());
		const { needs_met, note_entry_needs } = await import('../../src/runtime/region-needs.ts');
		const identity = new URL('/_app/ogygia/og-region.loader-lost.js', location.href).href;
		note_entry_needs(identity, 'env');
		await expect(needs_met(identity)).resolves.toBeUndefined();
		const reader = new URL('/_app/immutable/env-reader.loader-lost.js', location.href).href;
		const { env } = (await import(/* @vite-ignore */ reader)) as { env: Record<string, unknown> };
		expect(env).toEqual({});
		await expect.poll(() => said.mock.calls.flat().join(' ')).toContain('kit_env_missing');
	}
);
