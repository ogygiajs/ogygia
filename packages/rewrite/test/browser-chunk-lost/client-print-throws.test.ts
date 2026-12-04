// The realm's restorer and wording chunks lost, and the console itself throwing (src/client.ts): a
// failure to say the failure never reaches the answers waiting for the restorer.
import { expect, test, vi } from 'vitest';
import type { PageGlobals } from '@ogygia/core/plugin/client';
import client from '../../src/client.ts';
import { saying } from '../../src/said.ts';

test('a console.error that throws while the lost restorer is said rejects no wait, and the answer goes in as it came', async () => {
	const printed = vi.spyOn(console, 'error').mockImplementationOnce(() => {
		throw new Error('the console is gone');
	});
	const w = window as PageGlobals;
	client.boot!({ kitPage: false });
	const tpl = document.createElement('template');
	tpl.innerHTML = '<p>as it came</p>';
	await expect(client.hooks!.answerParsed!({ fragment: tpl.content })).resolves.toBeUndefined();
	await expect(w.__og_restore_ready).resolves.toBeUndefined();
	await expect(saying.settled()).resolves.toBeUndefined();
	expect(printed).toHaveBeenCalledTimes(1);
	expect(tpl.content.firstElementChild!.outerHTML).toBe('<p>as it came</p>');
});
