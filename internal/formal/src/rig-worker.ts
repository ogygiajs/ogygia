/**
 * A rig's plans (src/rigs.ts) drawn off the main thread: a browser test's command asks for them,
 * and drawing a graph takes seconds, so the test runner's own thread (which serves every test's
 * modules) is never held up. `workerData` is `{ name, bug? , clean? }`: the rig's own plan, a
 * planted bug's, or (`clean`) the design walked from where the bugs fork. It posts them back.
 */
import { parentPort, workerData } from 'node:worker_threads';
import { rig_bug_plan, rig_clean_plans, rig_plan } from './rigs.ts';

const { name, bug, clean } = workerData as { name: string; bug?: string; clean?: boolean };
parentPort!.postMessage(
	clean === true
		? rig_clean_plans(name)
		: bug === undefined
			? rig_plan(name)
			: rig_bug_plan(name, bug)
);
