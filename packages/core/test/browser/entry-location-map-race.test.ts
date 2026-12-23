// TWO ISLANDS' RECOVERIES, ONE MAP (runtime/entry-locations.ts `current_location`, #3077). Both
// islands' files went with the old build, and the edge still answers the old map, which names both.
// Each recovery lets that map go once its host says the file is gone, and reads it again. One lets
// it go while the other recovery's read of the map is out: it lets go of the map it saw, never that
// read, which answers the other island, and both wake on the current build's file.
//
// The two recoveries start in whatever order their imports fail, and may share the first read or
// not: the edge answers the old map until B's recovery asks whether its file is gone, then holds
// the next read, whoever makes it, until B has let the map go.
//
// Its own file: the maps read are module state shared by a file's tests.
import { afterEach, expect, test, vi } from 'vitest';
import { import_entry, note_entry_location } from '../../src/runtime/entry-locations.ts';

afterEach(() => vi.unstubAllGlobals());

const BASE = '/test/browser/fixtures';
const A = `${BASE}/ogygia/og-region.000000000aa1.js`;
const B = `${BASE}/ogygia/og-region.000000000aa2.js`;
const A_GONE = './immutable/og-region.000000000aa1.Race11.js';
const B_GONE = './immutable/og-region.000000000aa2.Race22.js';

test('a read of the map out while another recovery lets the old map go is not ended by it, and both islands wake on it', async () => {
	note_entry_location(A, `${BASE}/${A_GONE.slice(2)}`);
	note_entry_location(B, `${BASE}/${B_GONE.slice(2)}`);
	const real = fetch;
	let reads_after_held = 0;
	let b_asked = false;
	let read_out_at_drop = false;
	let let_b_hear!: () => void;
	const b_heard = new Promise<void>((r) => (let_b_hear = r));
	let b_dropped!: () => void;
	const after_b_drop = new Promise<void>((r) => (b_dropped = r));
	vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = String(input);
		if (url.endsWith('/ogygia.json')) {
			if (read_out_at_drop) reads_after_held++;
			if (!b_asked)
				return Response.json({
					'./ogygia/og-region.000000000aa1.js': A_GONE,
					'./ogygia/og-region.000000000aa2.js': B_GONE
				});
			if (!read_out_at_drop) {
				read_out_at_drop = true;
				let_b_hear();
				await after_b_drop;
			}
			return real(input, init);
		}
		if (init?.method === 'HEAD' && url.endsWith(B_GONE.slice(1))) {
			b_asked = true;
			await b_heard;
			const res = await real(input, init);
			setTimeout(b_dropped, 0);
			return res;
		}
		return real(input, init);
	});
	const [a, b] = await Promise.all([
		import_entry<{ default: string }>(A),
		import_entry<{ default: string }>(B)
	]);
	expect(a.default).toBe('current');
	expect(b.default).toBe('current');
	expect(read_out_at_drop).toBe(true);
	expect(reads_after_held, 'the read held across the drop answered both islands').toBe(0);
});
