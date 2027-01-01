import { afterEach, expect, test, vi } from 'vitest';

const late = { failed: false };
vi.mock('../../src/runtime/import-again.ts', async (orig) => {
	const real = await orig<typeof import('../../src/runtime/import-again.ts')>();
	return {
		...real,
		import_file: (url: string) => {
			if (String(url).includes('aa2.Cur.js') && !late.failed) {
				late.failed = true;
				return Promise.reject(new TypeError('404 at an edge the file had not reached'));
			}
			return real.import_file(url as never);
		}
	};
});

const { import_entry, note_entry_location } = await import('../../src/runtime/entry-locations.ts');

afterEach(() => vi.unstubAllGlobals());

const B = '/test/browser/fixtures/ogygia/og-region.000000000aa2.js';
const CUR = './immutable/og-region.000000000aa2.Cur.js';

test('the island’s own file was late at the edge, and the map names it: the next round imports it again, and the island wakes', async () => {
	note_entry_location(B, `/test/browser/fixtures/${CUR.slice(2)}`);
	const real = fetch;
	let heads = 0;
	vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
		const url = String(input);
		if (url.endsWith('/ogygia.json'))
			return Promise.resolve(Response.json({ './ogygia/og-region.000000000aa2.js': CUR }));
		if (init?.method === 'HEAD' && url.includes('aa2.Cur.js') && heads++ === 0)
			return Promise.resolve(new Response(null, { status: 404 }));
		return real(input, init);
	});
	const m = await import_entry<{ default: string }>(B);
	expect(m.default).toBe('current');
}, 30_000);
