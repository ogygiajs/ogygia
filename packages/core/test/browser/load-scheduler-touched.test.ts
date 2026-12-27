import { expect, test } from 'vitest';
import {
	critical_outcome,
	LoadSlot,
	start_load_scheduler
} from '../../src/runtime/load-scheduler.ts';
import { after_document_painted } from '../../src/runtime/schedule.ts';
import { tick } from './_line-tick.ts';

test('a click before the critical wait began means it waits on nothing', async () => {
	start_load_scheduler();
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
