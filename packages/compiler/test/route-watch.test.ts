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
	const state = { moved: false };
	const replayed: string[] = [];
	const watch = new RouteWatch<string>(
		() => (state.moved ? ['ogygia:server/route-csr'] : []),
		() => {},
		(server, file, event: FileEvent) => void replayed.push(`${server} ${event} ${file}`)
	);
	const at = { scope: scope(), server: 'a' };
	return { state, replayed, watch, at };
};

test('a file deleted while its create is read again is never replayed as a create of a file that is gone', () => {
	const { state, replayed, watch, at } = rig();
	watch.heard('/app/src/routes/ghost/+page.svelte', 'create', at);
	vi.advanceTimersByTime(40);
	watch.heard('/app/src/routes/ghost/+page.svelte', 'delete', at);
	state.moved = true;
	vi.advanceTimersByTime(1_000);
	expect(replayed).toEqual([]);
});
