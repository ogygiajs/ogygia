// THE EARLY START OF THE LOAD WAKE'S CODE (src/early-code.ts), run as the page runs it: its constant
// script, inline, reading its data block. After the first contentful paint it adds a low-priority
// modulepreload per file, at most EARLY_CODE_WINDOW in flight, the next as one ends, never for a
// file already linked; and nothing at all on a page that marks a critical resource or once the
// runtime is up (its own wake owns the downloads then). The server's half: test/early-code.test.ts.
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
	'after first paint: a low-priority modulepreload per file, a few at a time, none for a file already linked',
	async () => {
		const files = Array.from({ length: EARLY_CODE_WINDOW + 2 }, (_, i) => `/early-w-${i}.js`);
		for (const f of files) await commands.hold_downloads(f);
		const linked = document.createElement('link');
		linked.rel = 'modulepreload';
		linked.href = '/early-w-linked.js';
		document.head.append(linked);
		try {
			await painted();
			run_early_start(['/early-w-linked.js', ...files]);
			if (!PAINT) {
				await settle();
				expect(early_links()).toHaveLength(0);
				return;
			}
			await expect.poll(() => early_links().length).toBe(EARLY_CODE_WINDOW);
			await settle();
			expect(early_links()).toHaveLength(EARLY_CODE_WINDOW);
			for (const l of early_links()) {
				expect(l.getAttribute('fetchpriority')).toBe('low');
				expect(l.parentNode).toBe(document.head);
			}
			expect(early_links().map((l) => new URL(l.href).pathname)).toEqual(
				files.slice(0, EARLY_CODE_WINDOW)
			);
			await commands.keep_downloads(files[0]!);
			await expect.poll(() => early_links().length).toBe(EARLY_CODE_WINDOW + 1);
			for (const f of files) await commands.keep_downloads(f);
			await expect.poll(() => early_links().length).toBe(files.length);
			await settle();
			expect(early_links().map((l) => new URL(l.href).pathname)).toEqual(files);
		} finally {
			for (const f of files) await commands.keep_downloads(f);
			linked.remove();
		}
	}
);

it_with_network_routes(
	'a page that holds a critical resource (fetchpriority="high"): nothing',
	async () => {
		const hero = document.createElement('img');
		hero.setAttribute('fetchpriority', 'HIGH');
		document.body.append(hero);
		try {
			await painted();
			run_early_start(['/early-c-0.js']);
			await settle();
			expect(early_links()).toHaveLength(0);
		} finally {
			hero.remove();
		}
	}
);
