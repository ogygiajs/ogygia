import { yield_task } from '../../src/runtime/schedule.ts';

/**
 * A timer task, then the hops the downloads line grants its slots in, one slot per hop: WebKit, with
 * no `scheduler.yield`, delivers a hop after a timer queued before it.
 */
export async function tick(ms = 0): Promise<void> {
	await new Promise((r) => setTimeout(r, ms));
	for (let hop = 0; hop < 8; hop++) await yield_task();
}
