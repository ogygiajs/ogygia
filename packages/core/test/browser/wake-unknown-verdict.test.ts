// A WAKE WHOSE CODE FAILED IN A WAY ITS LOADER CANNOT TELL (#2289). One rule decides what a failed
// download does next, for an island's code and for a page's classes (runtime/network.ts
// `download_next`). A loader that knows no file (a module that shares its chunk) can only ask for
// the same specifier again, which the browser keeps failed: no try heals it, so the wake gives it
// up at once, with no backoff.
// Its own file: the class loaders are read once, when the module loads.
import { afterEach, expect, inject, test } from 'vitest';
import { stringify } from 'devalue';
import { observe } from '@ogygia/machine';
import { from_b64 } from './b64.ts';
import { wire_loaders } from '../_stubs/region.transportables.ts';

const PATH = 'test/wake-unknown';
let asked = 0;
wire_loaders[PATH] = [
	async () => {
		asked++;
		throw new TypeError(
			`Failed to fetch dynamically imported module: ${location.origin}/shared-chunk.js`
		);
	},
	null,
	import.meta.url
] as const;

const { bootDev } = await import('../../src/runtime/full.ts');
const { REF_WIRE_KEY } = await import('../../src/ref.ts');

/** The dev runtime's guard against reloading a tab twice in a row (runtime/stale-deps.ts). */
const DEV_RELOADED_AT = 'ogygia:dev:dep-reload';

afterEach(() => {
	document.body.innerHTML = '';
});

test('an island whose own props hold a class its loader cannot tell about gives it up at once: no backoff that could not heal it (#2289)', async () => {
	sessionStorage.setItem(DEV_RELOADED_AT, String(Date.now()));
	const moves: string[] = [];
	const stop = observe((name, from, to) => {
		if (name === 'wake' && to) moves.push(`${from.kind} -> ${to.kind}`);
	});
	const real_error = console.error;
	console.error = () => {};
	try {
		document.body.innerHTML = from_b64(inject('counter_ssr_b64'));
		const sidecar = document.querySelector('script[data-ogygia-props]')!;
		const stamp = { stamp: true };
		sidecar.setAttribute('data-og-wire', PATH);
		sidecar.textContent = stringify(
			{ start: 3, stamp },
			{
				[REF_WIRE_KEY]: (v: unknown) =>
					v === stamp ? { k: 'wire', i: 'w-unknown', t: `${PATH}#Stamp`, d: 'x' } : undefined
			}
		);
		bootDev();
		await expect.poll(() => moves.includes('waking -> failed'), { timeout: 10_000 }).toBe(true);
		expect(moves, 'never tried again on the backoff').not.toContain('waking -> retrying');
		const before = asked;
		await new Promise((r) => setTimeout(r, 800));
		expect(asked, 'nothing asked for after it failed').toBe(before);
	} finally {
		console.error = real_error;
		stop();
	}
});
