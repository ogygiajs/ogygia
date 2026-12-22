import { afterEach, expect, test, vi } from 'vitest';
import { import_entry, note_entry_location } from '../../src/runtime/entry-locations.ts';

afterEach(() => vi.unstubAllGlobals());

const A = '/test/browser/fixtures/ogygia/og-region.000000000aa1.js';
const B = '/test/browser/fixtures/ogygia/og-region.000000000aa2.js';
const OLD_A = './immutable/og-region.000000000aa1.OldDropA.js';
const OLD_B = './immutable/og-region.000000000aa2.OldDropB.js';

/** A promise and the function that settles it. */
function gate<T>(): { promise: Promise<T>; open: (value: T) => void } {
	let open!: (value: T) => void;
	const promise = new Promise<T>((resolve) => (open = resolve));
	return { promise, open };
}

const tasks = () => new Promise((resolve) => setTimeout(resolve, 0));

test('an island letting go of the stale map it saw leaves the read another island has out: that island wakes on it, with no round more', async () => {
	note_entry_location(A, `/test/browser/fixtures/${OLD_A.slice(2)}`);
	note_entry_location(B, `/test/browser/fixtures/${OLD_B.slice(2)}`);
	const real = fetch;
	const head_a = gate<Response>();
	const head_b = gate<Response>();
	const second_read = gate<Response>();
	const second_read_out = gate<void>();
	const a_asked = gate<void>();
	const b_asked = gate<void>();
	let reads = 0;
	vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
		const url = String(input);
		if (url.endsWith('/ogygia.json')) {
			reads++;
			if (reads === 1)
				return Promise.resolve(
					Response.json({
						'./ogygia/og-region.000000000aa1.js': OLD_A,
						'./ogygia/og-region.000000000aa2.js': OLD_B
					})
				);
			if (reads === 2) {
				second_read_out.open();
				return second_read.promise;
			}
		}
		if (init?.method === 'HEAD' && url.endsWith(OLD_A.slice(1))) {
			a_asked.open();
			return head_a.promise;
		}
		if (init?.method === 'HEAD' && url.endsWith(OLD_B.slice(1))) {
			b_asked.open();
			return head_b.promise;
		}
		return real(input, init);
	});
	const started = performance.now();
	const a = import_entry<{ default: string }>(A).then((m) => ({
		m,
		after: performance.now() - started
	}));
	const b = import_entry<{ default: string }>(B);
	await Promise.all([a_asked.promise, b_asked.promise]);
	head_a.open(new Response(null, { status: 404 }));
	await second_read_out.promise;
	head_b.open(new Response(null, { status: 404 }));
	await tasks();
	second_read.open(
		Response.json({
			'./ogygia/og-region.000000000aa1.js': './immutable/og-region.000000000aa1.Cur.js',
			'./ogygia/og-region.000000000aa2.js': './immutable/og-region.000000000aa2.Cur.js'
		})
	);
	const woke = await a;
	expect(woke.m.default).toBe('current');
	expect((await b).default).toBe('current');
	expect(reads, 'the read A had out answered both islands').toBe(2);
	expect(woke.after, 'A waited one round (1 s), not the next one (3 s more)').toBeLessThan(3000);
});
