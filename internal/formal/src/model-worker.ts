/**
 * One model of `pnpm formal` checked off the main thread (`check_in_workers` in src/run.ts): the
 * worker is started with a model's name as its `workerData`, checks that model alone over the
 * formal area's modules, and answers once, with its outcome (`traces` as entries), or with
 * `{ error }` when the check threw.
 */
import { parentPort, workerData } from 'node:worker_threads';
import { MODELS } from './models.ts';
import { check_models, error_text, formal_modules } from './run.ts';

const name = workerData as string;
try {
	const m = MODELS.find((model) => model.name === name);
	if (m === undefined) throw new Error(`no model is named ${name}`);
	const out = check_models([m], formal_modules());
	parentPort!.postMessage({ out: { ...out, traces: [...out.traces] } });
} catch (error) {
	parentPort!.postMessage({ error: error_text(error) });
}
