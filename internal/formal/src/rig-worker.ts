/**
 * A rig's plans (src/rigs.ts) drawn off the main thread, one worker for a whole run: a browser
 * test's command asks for them, drawing a graph takes seconds, so the test runner's own thread
 * (which serves every test's modules) is never held up, and a graph drawn once is kept for every
 * plan after it. Each message is `{ id, name, bug?, clean? }`: the rig's own plan, a planted bug's,
 * or (`clean`, the bugs of this part) the design walked from where those bugs fork. It answers
 * `{ id, plan }`, or `{ id, error }` when drawing threw.
 */
import { parentPort } from 'node:worker_threads';
import { rig_bug_plan, rig_clean_plans, rig_plan } from './rigs.ts';

export interface RigAsk {
	readonly name: string;
	readonly bug?: string;
	readonly clean?: readonly string[];
}

parentPort!.on('message', ({ id, name, bug, clean }: RigAsk & { id: number }) => {
	try {
		parentPort!.postMessage({
			id,
			plan:
				clean !== undefined
					? rig_clean_plans(name, clean)
					: bug === undefined
						? rig_plan(name)
						: rig_bug_plan(name, bug)
		});
	} catch (error) {
		parentPort!.postMessage({
			id,
			error: error instanceof Error ? (error.stack ?? error.message) : String(error)
		});
	}
});
