/**
 * The Record tab's ask whether the profiler is mounted (`SessionTab.svelte`). Made here, in a .ts
 * module, so the build checks its options and ships no runtime check of them.
 *
 * @packageDocumentation
 */
import { flights, type Flights } from '@ogygia/machine';
import { PROFILER_BASE } from './profiler-base.ts';

/** Is the profiler here? Asked once and kept; a probe the network failed is not kept (the next
 *  ask probes again). `heard` hears each answer the server gives. */
export function profiler_probe(heard: (here: boolean) => void): Flights<void, boolean> {
	return flights({
		name: 'devtools profiler probe',
		run: () =>
			fetch(PROFILER_BASE, { redirect: 'manual' }).then((r) => {
				const here = r.status !== 404;
				heard(here);
				return here;
			})
	});
}
