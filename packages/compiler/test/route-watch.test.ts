// What a dev server's route watch reads again, and which event it replays, given what each read of
// the route answers finds (`changed`, scripted here per read).
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { scope } from '@ogygia/machine';
import { RouteWatch } from '../src/vite/route-watch.ts';
import type { FileEvent } from '../src/kit.ts';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

/** A watch whose reads find a change only while `moved` is true, and what it replayed. */
const rig = () => {
	const state = { moved: false, reads: 0 };
	const replayed: string[] = [];
	const events: FileEvent[] = [];
	const watch = new RouteWatch<string>(
		(_file, event) => {
			state.reads++;
			events.push(event);
			return state.moved ? ['ogygia:server/route-csr'] : [];
		},
		() => {},
		(server, file, event: FileEvent) => void replayed.push(`${server} ${event} ${file}`)
	);
	const at = { scope: scope(), server: 'a' };
	return { state, replayed, events, watch, at };
};

test('a create followed by an update whose own read finds a change is still read again as a create', () => {
	const { state, events, watch, at } = rig();
	watch.heard('/app/src/routes/work/+page.ts', 'create', at);
	state.moved = true;
	watch.heard('/app/src/routes/work/+page.ts', 'update', at);
	state.moved = false;
	vi.advanceTimersByTime(1_000);
	expect(events).toEqual(['create', 'update', 'create']);
});

test('a file deleted while its create is read again is never replayed as a create of a file that is gone', () => {
	const { state, replayed, watch, at } = rig();
	watch.heard('/app/src/routes/ghost/+page.svelte', 'create', at);
	vi.advanceTimersByTime(40);
	watch.heard('/app/src/routes/ghost/+page.svelte', 'delete', at);
	state.moved = true;
	vi.advanceTimersByTime(1_000);
	expect(replayed).toEqual([]);
});

test('a file heard twice on one server before its second read (once per environment) is read again once', () => {
	const { state, watch, at } = rig();
	watch.heard('/app/src/routes/+page.ts', 'update', at);
	watch.heard('/app/src/routes/+page.ts', 'update', at);
	vi.advanceTimersByTime(1_000);
	expect(state.reads).toBe(3);
});
