import { decisions, type Decisions } from '@ogygia/machine';

/** What an app turned on: the dock, the profiler. */
export type DevtoolsOn = { dock: boolean; profiler: boolean };

/**
 * What a build ships for it. `client`: the browser half, the dock's realm (which carries the
 * profiler's beacon), the beacon alone, or none. `server`: the server half. `events`: core's events
 * compiled in, the dock's reading. `measure`: the profiler's build records and its UI.
 */
export type DevtoolsShips = {
	client: 'dock' | 'beacon' | null;
	server: boolean;
	events: boolean;
	measure: boolean;
};

/** Which halves of devtools a build ships, from what is on: the one place that says it (#2619). */
export const DEVTOOLS_SHIPS: Decisions<DevtoolsOn, DevtoolsShips> = decisions({
	name: 'devtools ships',
	inputs: { dock: [false, true], profiler: [false, true] } as const,
	decide: (i) => ({
		client: (i.dock && 'dock') || (i.profiler && 'beacon') || null,
		server: i.dock || i.profiler,
		events: i.dock,
		measure: i.profiler
	})
});
