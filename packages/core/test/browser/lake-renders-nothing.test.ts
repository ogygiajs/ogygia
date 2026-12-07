// A lake on a Kit page holding a region whose component renders no element: Kit adopts the lake,
// and the runtime hydrates the region inside with no mismatch (#2635).
import { afterEach, expect, inject, test, vi } from 'vitest';
import { hydrate, unmount } from 'svelte';
import { from_b64 } from './b64.ts';
import { bootDev } from '../../src/runtime/full.ts';
import { publish_kit_page, unpublish_kit_page } from './_kit-thread.svelte.ts';
import LakeKitEmptyHost from './fixtures/LakeKitEmptyHost.svelte';

const HYDRATED = 'ogygia-region[data-hydrated]';
const mounts = () => (window as unknown as { __og_mounts?: string[] }).__og_mounts ?? [];

afterEach(() => {
	document.body.replaceChildren();
	delete (window as unknown as { __og_mounts?: string[] }).__og_mounts;
});

test('a lake on a Kit page, holding an island that renders no element: no mismatch, one mount', async () => {
	publish_kit_page();
	const warn = vi.spyOn(console, 'warn');
	let app: ReturnType<typeof hydrate> | null = null;
	try {
		document.body.innerHTML = `<script>__sveltekit_lab = {};\x3C/script><div data-mount>${from_b64(inject('lake_kit_empty_ssr_b64'))}</div>`;
		const frozen = document.querySelector('[data-frozen]');
		app = hydrate(LakeKitEmptyHost, { target: document.querySelector('[data-mount]')! });
		bootDev();
		await expect
			.poll(() => document.querySelector(HYDRATED) !== null, { timeout: 10_000 })
			.toBe(true);
		await expect.poll(() => mounts().length).toBe(1);
		const warned = warn.mock.calls.map((args) => args.map(String).join(' '));
		expect(warned.filter((w) => w.includes('hydration_mismatch'))).toEqual([]);
		expect(mounts()).toEqual(['empty']);
		expect(document.querySelector('[data-frozen]')).toBe(frozen);
	} finally {
		warn.mockRestore();
		if (app) await unmount(app);
		unpublish_kit_page();
	}
});
