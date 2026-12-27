import { expect, it } from 'vitest';
import { hear_responses, response_of } from '../../src/runtime/import-again.ts';

it('a download that finished before the record started is in it once it has', async () => {
	const url = new URL('./fixtures/entry-current.ts?before-the-record=1', import.meta.url).href;
	await (await fetch(url)).text();
	// oxlint-disable-next-line ogygia/downloads-heard -- the case is that the page's own timeline held the entry before the record started
	await expect.poll(() => performance.getEntriesByName(url, 'resource').length).toBeGreaterThan(0);
	hear_responses();
	// (the page's own timeline no longer holds it: only what the record heard answers)
	// oxlint-disable-next-line ogygia/downloads-heard -- the case is that the page's timeline is empty, so only the record can answer
	performance.clearResourceTimings();
	// oxlint-disable-next-line ogygia/downloads-heard -- the case is that the page's timeline is empty, so only the record can answer
	expect(performance.getEntriesByName(url, 'resource')).toHaveLength(0);
	// (WebKit reports no status: 0, "answered, status unknown"; a download the record never heard is null)
	await expect.poll(() => response_of(url)).not.toBeNull();
});
