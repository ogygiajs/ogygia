import { afterEach, expect, test, vi } from 'vitest';
import { import_entry, note_entry_location } from '../../src/runtime/entry-locations.ts';

afterEach(() => vi.unstubAllGlobals());

const A = '/test/browser/fixtures/ogygia/og-region.000000000aa1.js';
const B = '/test/browser/fixtures/ogygia/og-region.000000000aa2.js';
const A1 = './immutable/og-region.000000000aa1.Build1A.js';
const B1 = './immutable/og-region.000000000aa2.Build1B.js';
const B2 = './immutable/og-region.000000000aa2.Build2B.js';
const B3 = './immutable/og-region.000000000aa2.Cur.js';

test('after a second deploy, an island whose kept map names a file that deploy took reads the map again and wakes on the build current now', async () => {
	note_entry_location(A, `/test/browser/fixtures/${A1.slice(2)}`);
	note_entry_location(B, `/test/browser/fixtures/${B1.slice(2)}`);
	const real = fetch;
	let build = 2;
	const reads: number[] = [];
	vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
		const url = String(input);
		if (url.endsWith('/ogygia.json')) {
			reads.push(build);
			return Promise.resolve(
				Response.json({
					'./ogygia/og-region.000000000aa1.js': './immutable/og-region.000000000aa1.Cur.js',
					'./ogygia/og-region.000000000aa2.js': build === 2 ? B2 : B3
				})
			);
		}
		if (init?.method === 'HEAD' && /\.Build\d[AB]\.js/.test(url))
			return Promise.resolve(new Response(null, { status: 404 }));
		return real(input, init);
	});
	expect((await import_entry<{ default: string }>(A)).default).toBe('current');
	build = 3;
	const m = await import_entry<{ default: string }>(B);
	expect(m.default).toBe('current');
	expect(reads, 'the map kept from deploy 2, then read again after deploy 3').toEqual([2, 3]);
});
