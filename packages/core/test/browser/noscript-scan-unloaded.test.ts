// The noscript scan loads on use (#2523). A load that fails (here after its import, as a cut
// download rejects) leaves the parse that waited on it to
// read the `<noscript>` with scripting off, and that parse says so: once, with the load's error.
import { expect, test, vi } from 'vitest';
import { noscript_ready, parse_region_html, vouch_page_html } from '../../src/runtime/html-sink.ts';

vi.mock('../../src/runtime/import-again.ts', async (original) => {
	const real = await original<typeof import('../../src/runtime/import-again.ts')>();
	return {
		...real,
		import_again: <T>(load: () => Promise<T>) =>
			real.import_again(() =>
				load().then((): T => {
					throw new Error('scan download cut');
				})
			)
	};
});

test('a noscript scan that does not load is said once, by the parse that needed it, with the load’s error', async () => {
	const out: string[] = [];
	const note = (...args: unknown[]) => void out.push(args.map(String).join(' '));
	vi.spyOn(console, 'warn').mockImplementation(note);
	vi.spyOn(console, 'error').mockImplementation(note);
	try {
		const html = vouch_page_html('<p>a</p><noscript><b>n</b></noscript>');
		await noscript_ready(html);
		parse_region_html(html);
		const said = out.filter((s) => s.includes('noscript_scan_unloaded'));
		expect(said).toHaveLength(1);
		expect(said[0]).toContain('scan download cut');
	} finally {
		vi.restoreAllMocks();
	}
});
