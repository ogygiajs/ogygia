/**
 * The server's read trace: work that may be kept (a cached hole render) runs in its own read set
 * (plugin/reads.ts), found through every await of it, so a read lands on the render that made it even
 * when one request renders many holes at once (a batch). Unobserved work (a plugin's own read of
 * the request, `app.unobserved`) notes nothing, through every await of it too.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { slot as shared } from '@ogygia/machine';
import { current_facts } from '../plugin/facts.ts';
import { ReadSet, set_open_reads, set_quiet_reads, type Reads } from '../plugin/reads.ts';

// One pair of storages for the process, as the reads slot is one (plugin/reads.ts): a copy of core
// loaded after another sets the slot's readers again, and they must find the work the first copy's
// `trace_reads` and `unobserved` run (test/read-trace-copies.test.ts)
const { open, quiet } = shared<{
	open: AsyncLocalStorage<Reads>;
	quiet: AsyncLocalStorage<true>;
}>({
	name: 'ogygia.read-trace',
	version: 1,
	make: () => ({ open: new AsyncLocalStorage(), quiet: new AsyncLocalStorage() })
});
set_open_reads(() => open.getStore());
set_quiet_reads(() => quiet.getStore() === true);

/** Run `work` in a read set of its own, under the one running now (or the request's): what it read
 *  is in `reads` once it has settled. */
export function trace_reads<T>(work: () => T): { reads: Reads; value: T } {
	const reads = new ReadSet(open.getStore() ?? current_facts()?.reads ?? null);
	return { reads, value: open.run(reads, work) };
}

/** Run `work` with no read noted anywhere: what it reads is its caller's own business (a vary
 *  owner reading its cookie, the app's `visitor` called by core). */
export function unobserved<T>(work: () => T): T {
	return quiet.run(true, work);
}
