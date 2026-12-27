import { expect, test } from 'vitest';
import { bootDev } from '../../src/runtime/full.ts';
import { response_of } from '../../src/runtime/import-again.ts';
import { critical_outcome, LoadSlot } from '../../src/runtime/load-scheduler.ts';
import { after_document_painted } from '../../src/runtime/schedule.ts';
import { tick } from './_line-tick.ts';

test('a click after the boot and before the critical wait began means it waits on nothing', async () => {
	bootDev();
	document.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
	const hero = document.createElement('img');
	hero.setAttribute('fetchpriority', 'high');
	Object.defineProperty(hero, 'complete', { configurable: true, get: () => false });
	document.body.append(hero);
	let started = false;
	void new LoadSlot({ kind: 'code', cls: 'visible' }).ready.then(() => (started = true));
	await after_document_painted();
	await tick();
	expect(started).toBe(true);
	expect(critical_outcome()?.outcome).toBe('none');
	hero.remove();
});

test('a download that finishes after the boot is in the loader record, whatever the page timeline holds', async () => {
	bootDev();
	const url = new URL('./fixtures/entry-current.ts?after-the-boot=1', import.meta.url).href;
	await (await fetch(url)).text();
	// oxlint-disable-next-line ogygia/downloads-heard -- the case is that the page's own timeline held the entry before it is cleared
	await expect.poll(() => performance.getEntriesByName(url, 'resource').length).toBeGreaterThan(0);
	// oxlint-disable-next-line ogygia/downloads-heard -- the case is that the page's timeline is empty, so only the record can answer
	performance.clearResourceTimings();
	// (WebKit reports no status: 0, "answered, status unknown"; a download the record never heard is null)
	await expect.poll(() => response_of(url)).not.toBeNull();
});
