import { expect, it } from 'vitest';
import { content_hmr } from '../src/vite/hmr.ts';

it('an hmrDebounceMs a timer cannot hold fails when the plugin is made, with content_hmr_debounce_invalid', () => {
	for (const [bad, shown] of [
		[Infinity, 'Infinity.'],
		[Number.NaN, 'NaN.'],
		[2 ** 31, '2147483648.'],
		['50', 'the string "50".']
	] as const)
		expect(() =>
			// @ts-expect-error -- '50' is a string, passed to see it refused
			content_hmr({ hmrDebounceMs: bad })
		).toThrow(
			expect.objectContaining({
				code: 'content_hmr_debounce_invalid',
				message: expect.stringContaining(`hmrDebounceMs is ${shown}`)
			})
		);
});

it('an hmrDebounceMs from 0 up to the longest timer is taken, and one below 0 waits 0 ms as before', () => {
	for (const ok of [undefined, -5, 0, 50, 2 ** 31 - 1])
		expect(() => content_hmr({ hmrDebounceMs: ok })).not.toThrow();
});
