/**
 * A rig's plans (src/rigs.ts) drawn off the main thread, one worker for a whole run: a browser
 * test's command asks for them, drawing a graph takes seconds, so the test runner's own thread
 * (which serves every test's modules) is never held up, and a graph drawn once is kept for every
 * plan after it. Each message is `{ id, name, bug?, clean? }`: the rig's own plan, a planted bug's,
 * or (`clean`, the bugs of this part) the design walked from where those bugs fork. It answers
 * `{ id, plan }`, or `{ id, error }` when drawing threw.
 *
 * A plan depends only on the formal area (its designs, promises, machines and source), so each one
 * drawn is kept on disk (`PLANS`), named by a hash of the whole area, of the checker's version and
 * of what was asked: a run that finds it there reads it, and draws no graph (CI keeps the folder
 * between runs). A new checker draws afresh.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parentPort } from 'node:worker_threads';
import { ROOT } from './machines.ts';
import { rig_bug_plan, rig_clean_plans, rig_plan } from './rigs.ts';

export interface RigAsk {
	readonly name: string;
	readonly bug?: string;
	readonly clean?: readonly string[];
}

/** Where drawn plans are kept: `OGYGIA_FORMAL_PLANS`, or a folder in node_modules' cache. */
export const PLANS =
	process.env.OGYGIA_FORMAL_PLANS ?? join(ROOT, 'node_modules', '.cache', 'ogygia-formal-plans');

const AREA = join(ROOT, 'internal', 'formal');

/** Every file a plan is drawn from, by path, in order: the formal area's designs, promises,
 *  machines and source. */
function area_files(dir = AREA, rel = ''): string[] {
	return readdirSync(join(dir, rel), { withFileTypes: true })
		.filter((e) => e.name !== 'node_modules' && e.name !== 'traces' && e.name !== 'test')
		.flatMap((e) => {
			const path = rel === '' ? e.name : `${rel}/${e.name}`;
			return e.isDirectory() ? area_files(dir, path) : [path];
		})
		.sort();
}

/** A hash of the whole formal area, once per worker. */
const area = (() => {
	const hash = createHash('sha256');
	for (const f of area_files())
		hash
			.update(f)
			.update('\0')
			.update(readFileSync(join(AREA, f)));
	return hash.digest('hex');
})();

/** The version of everystate, the checker that draws the plans, as installed beside the area. */
export const CHECKER: string = JSON.parse(
	readFileSync(join(AREA, 'node_modules', 'everystate', 'package.json'), 'utf8')
).version;

/** The name `ask`'s plan is kept under: the area's hash, `checker`'s version and the ask. */
export function plan_key(ask: RigAsk, checker = CHECKER): string {
	return createHash('sha256')
		.update(area)
		.update(JSON.stringify([checker, ask.name, ask.bug ?? null, ask.clean ?? null]))
		.digest('hex');
}

/** What `ask` draws, read from `PLANS` when it was drawn from this same area, by this same checker,
 *  before. */
export function plan_for(ask: RigAsk): unknown {
	const file = join(PLANS, `${plan_key(ask)}.json`);
	try {
		return JSON.parse(readFileSync(file, 'utf8'));
		// oxlint-disable-next-line ogygia/no-silent-failures -- a plan not kept yet is drawn below
	} catch {}
	const plan =
		ask.clean !== undefined
			? rig_clean_plans(ask.name, ask.clean)
			: ask.bug === undefined
				? rig_plan(ask.name)
				: rig_bug_plan(ask.name, ask.bug);
	mkdirSync(PLANS, { recursive: true });
	const part = `${file}.${process.pid}.part`;
	writeFileSync(part, JSON.stringify(plan));
	renameSync(part, file);
	return plan;
}

parentPort?.on('message', ({ id, ...ask }: RigAsk & { id: number }) => {
	try {
		parentPort!.postMessage({ id, plan: plan_for(ask) });
	} catch (error) {
		parentPort!.postMessage({
			id,
			error: error instanceof Error ? (error.stack ?? error.message) : String(error)
		});
	}
});
