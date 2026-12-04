// The realm's restorer chunk lost and its wording chunk never answering (src/client.ts): saying the
// failure waits on that chunk, the answers waiting for the restorer never do.
import { expect, test, vi } from 'vitest';
import type { PageGlobals } from '@ogygia/core/plugin/client';
import client from '../../src/client.ts';
import { saying } from '../../src/said.ts';

test(
	'a wording chunk that never loads holds no answer: the wait for a lost restorer settles anyway',
	{ timeout: 5000 },
	async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const w = window as PageGlobals;
		client.boot!({ kitPage: false });
		const tpl = document.createElement('template');
		tpl.innerHTML = '<p>as it came</p>';
		await client.hooks!.answerParsed!({ fragment: tpl.content });
		await w.__og_restore_ready;
		expect(w.__og_restore).toBeUndefined();
		expect(tpl.content.firstElementChild!.outerHTML).toBe('<p>as it came</p>');
		const said = await Promise.race([
			saying.settled().then(() => 'said'),
			new Promise((done) => setTimeout(() => done('still saying'), 200))
		]);
		expect(said).toBe('still saying');
	}
);
