// Only the realm's restorer chunk lost (src/client.ts): the wording loads, so the page says the
// coded error, with its link, and the error itself.
import { expect, test, vi } from 'vitest';
import type { PageGlobals } from '@ogygia/core/plugin/client';
import client from '../../src/client.ts';
import { saying } from '../../src/said.ts';

test('a restorer that does not load, with its wording in, is said with its code and link', async () => {
	const printed = vi.spyOn(console, 'error').mockImplementation(() => {});
	const w = window as PageGlobals;
	client.boot!({ kitPage: false });
	await w.__og_restore_ready;
	await saying.settled();
	expect(printed).toHaveBeenCalledTimes(1);
	const [coded, cause] = printed.mock.calls[0];
	expect(String(coded)).toContain('restorer_unloaded');
	expect(String(coded)).toContain('https://ogygiajs.dev/e/restorer_unloaded');
	expect(cause).toBeInstanceOf(TypeError);
	expect(w.__og_restore).toBeUndefined();
});
