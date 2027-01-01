// A live region's island download holds a place in the downloads line until the download is done
// (runtime/load-scheduler.ts `LoadSlot`), even when the region leaves the page while it is out: the
// download goes on, so the place is not free yet (runtime/live-program.ts `live_hydrate`).
import { afterEach, expect, test } from 'vitest';
import { bootDev } from '../../src/runtime/full.ts';
import { _reset } from '../_frames.ts';
import { slots_of } from '../../src/runtime/load-scheduler.ts';
import { entry_gate } from './fixtures/entry-gates.ts';

/** An island entry that finishes loading when the test opens its gate. */
const GATED = '/test/browser/fixtures/gated-entry.ts?live-left-slot';
const tick = (ms = 50) => new Promise((r) => setTimeout(r, ms));

type LiveRegion = HTMLElement & {
	applyLive(desc: {
		id: string;
		module: string;
		props: Record<string, unknown>;
		html: string;
		hydrate?: string;
	}): Promise<void>;
};

afterEach(() => {
	document.body.innerHTML = '';
	_reset();
});

test('a live region that leaves while its island downloads keeps its download place until the download is done', async () => {
	const el = document.createElement('ogygia-region') as LiveRegion;
	el.setAttribute('live', '');
	document.body.append(el);
	bootDev();
	void el.applyLive({
		id: 'liveslot0001',
		module: GATED,
		props: {},
		html: '<p>server</p>',
		hydrate: 'load'
	});
	await expect.poll(() => slots_of(GATED).out, { timeout: 2_000 }).toBe(1);
	el.remove();
	await tick(100);
	expect(slots_of(GATED).out, 'the download is still out').toBe(1);
	entry_gate('live-left-slot').resolve();
	await expect.poll(() => slots_of(GATED).out, { timeout: 2_000 }).toBe(0);
});

test('a live region whose island download fails gives its download place back', async () => {
	const failing = '/test/browser/fixtures/gated-entry.ts?live-failed-slot';
	const el = document.createElement('ogygia-region') as LiveRegion;
	el.setAttribute('live', '');
	document.body.append(el);
	bootDev();
	void el
		.applyLive({
			id: 'liveslot0002',
			module: failing,
			props: {},
			html: '<p>server</p>',
			hydrate: 'load'
		})
		.catch(() => {});
	await expect.poll(() => slots_of(failing).out, { timeout: 2_000 }).toBe(1);
	const gate = entry_gate('live-failed-slot');
	// (the entry's own await is the only reader of the failure)
	gate.promise.catch(() => {});
	gate.reject(new Error('the island file threw'));
	await expect.poll(() => slots_of(failing).out, { timeout: 2_000 }).toBe(0);
});
