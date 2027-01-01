// What a dev server's route watch reads again, and which event it replays, given what each read of
// the route answers finds (`changed`, scripted here per read).
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { scope } from '@ogygia/machine';
import { RouteWatch } from '../src/vite/route-watch.ts';
import { route_reader, route_server_nodes, type FileEvent } from '../src/kit.ts';
import { memory_fs, type MemoryFs } from '../src/fs.ts';
import { fc } from '@ogygia/config/sim';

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

// A route folder made while dev runs (#2209): the folder's first file, a layout, is heard as a
// create; the page written after it is an add the watcher drops (new folder); the layout may be
// deleted at any time after. Seeded: each run draws when the page is written and when (if ever) the
// layout goes, and the watch runs over Kit's route reader on files in memory.
const ROUTES = '/app/src/routes';
const LAYOUT = `${ROUTES}/work/+layout.ts`;
const PAGE = `${ROUTES}/work/+page.svelte`;
// @why the second read comes twice the watcher's 50 ms drop window after the event (test: test/vite-hooks.test.ts › a save the watcher reports half-written is read again once it is written)
const WATCHER_QUIET_MS = 100;
const route_ids = (files: MemoryFs): string[] =>
	route_server_nodes(route_reader(files), ROUTES).map((r) => r.id);

test('a page whose add the watcher drops in a new folder is served once any later read lists the folder, in every ordering', () => {
	fc.assert(
		fc.property(
			fc.integer({ min: 1, max: 200 }),
			fc.option(fc.integer({ min: 1, max: 200 }).filter((t) => t !== 100)),
			(page_at, layout_gone_at) => {
				const files = memory_fs({ [`${ROUTES}/+page.svelte`]: '<h1>Home</h1>' });
				const routes = route_reader(files);
				const replayed: string[] = [];
				const watch = new RouteWatch<string>(
					(file, event) => (routes.touch(file, event) ? ['ogygia:server/route-csr'] : []),
					() => {},
					(server, file, event) => void replayed.push(`${server} ${event} ${file}`)
				);
				const at = { scope: scope(), server: 'a' };
				expect(route_server_nodes(routes, ROUTES).map((r) => r.id)).toEqual(['/']);
				setTimeout(() => files.set(PAGE, '<h1>Work</h1>'), page_at);
				if (layout_gone_at !== null)
					setTimeout(() => {
						files.set(LAYOUT, null);
						watch.heard(LAYOUT, 'delete', at);
					}, layout_gone_at);
				files.set(LAYOUT, 'export const ssr = true;');
				watch.heard(LAYOUT, 'create', at);
				vi.advanceTimersByTime(1_000);
				at.scope.close();
				const last_listing = layout_gone_at ?? WATCHER_QUIET_MS;
				if (page_at > last_listing) return;
				const dev = route_server_nodes(routes, ROUTES).map((r) => r.id);
				expect(dev).toEqual(route_ids(files));
				expect(dev).toContain('/work');
				if (layout_gone_at === null) expect(replayed).toEqual([`a create ${LAYOUT}`]);
			}
		),
		{
			seed: Number(process.env.OGYGIA_FUZZ_SEED ?? 2209),
			numRuns: Number(process.env.OGYGIA_FUZZ_RUNS ?? 300)
		}
	);
});
