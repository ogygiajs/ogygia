// A region whose component renders no element hydrates from its server HTML like any other (#2635).
import { afterEach, expect, inject, test, vi } from 'vitest';
import { from_b64 } from './b64.ts';
import { bootDev } from '../../src/runtime/full.ts';

const HYDRATED = 'ogygia-region[data-hydrated]';
const mounts = () => (window as unknown as { __og_mounts?: string[] }).__og_mounts ?? [];

afterEach(() => {
	document.body.replaceChildren();
	delete (window as unknown as { __og_mounts?: string[] }).__og_mounts;
});

async function hydrate_region(html: string, placed = () => {}): Promise<string[]> {
	const warn = vi.spyOn(console, 'warn');
	try {
		document.body.innerHTML = html;
		placed();
		bootDev();
		await expect
			.poll(() => document.querySelector(HYDRATED) !== null, { timeout: 10_000 })
			.toBe(true);
		await expect.poll(() => mounts().length).toBe(1);
		return warn.mock.calls.map((args) => args.map(String).join(' '));
	} finally {
		warn.mockRestore();
	}
}

test('a wake:load region that renders no element hydrates with no mismatch, and mounts once', async () => {
	const warned = await hydrate_region(from_b64(inject('mounts_empty_ssr_b64')));
	expect(warned.filter((w) => w.includes('hydration_mismatch'))).toEqual([]);
	expect(mounts()).toEqual(['empty']);
});

test('a wake:load region that renders one element still hydrates with no mismatch, keeping it', async () => {
	let server_span: Element | null = null;
	const warned = await hydrate_region(from_b64(inject('mounts_span_ssr_b64')), () => {
		server_span = document.querySelector('[data-testid="mounts-span"]');
	});
	expect(warned.filter((w) => w.includes('hydration_mismatch'))).toEqual([]);
	expect(mounts()).toEqual(['span']);
	expect(server_span).not.toBeNull();
	expect(document.querySelector('[data-testid="mounts-span"]')).toBe(server_span);
});
