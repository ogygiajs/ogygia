import { afterEach, expect } from 'vitest';
import { commands } from 'vitest/browser';
import { it_with_network_routes } from './_browsers.ts';
import { EARLY_CODE_WINDOW } from '../../src/early-code.ts';
import {
	PAINT,
	early_links,
	painted,
	remove_early_start,
	run_early_start,
	settle
} from './_early-code.ts';

afterEach(remove_early_start);

it_with_network_routes(
	'once the runtime is up (its own wake owns the downloads): no more early links',
	async () => {
		const files = Array.from({ length: EARLY_CODE_WINDOW + 2 }, (_, i) => `/early-r-${i}.js`);
		for (const f of files) await commands.hold_downloads(f);
		try {
			await painted();
			run_early_start(files);
			if (PAINT) await expect.poll(() => early_links().length).toBe(EARLY_CODE_WINDOW);
			customElements.define('ogygia-region', class extends HTMLElement {});
			for (const f of files) await commands.keep_downloads(f);
			await settle();
			expect(early_links()).toHaveLength(PAINT ? EARLY_CODE_WINDOW : 0);
		} finally {
			for (const f of files) await commands.keep_downloads(f);
		}
	}
);
