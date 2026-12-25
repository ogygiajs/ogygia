import { pbkdf2 } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import {
	NAME,
	rig_plan,
	rig_setup,
	rig_teardown,
	step_of,
	walks,
	type Plan
} from './formal-page-fresh-rig.ts';

beforeAll(rig_setup);
afterAll(rig_teardown);

/** The rig's plan, drawn once for the file's tests. */
let drawn: Plan | null = null;
const plan_of = (): Plan => (drawn ??= rig_plan(NAME) as unknown as Plan);

it('a page’s freshness at origin and at the edge takes every step of the design PageFresh at the rig’s sizes, compared with the design after each', async () => {
	const plan = plan_of();
	expect(plan.walks.length).toBeGreaterThan(0);
	expect(await walks(plan, true)).toEqual([]);
}, 1_200_000);

/** Walks CI's loaded runners reported, each by its start and its first steps: where their step
 *  waits on work off the event loop (a page's hashing runs on libuv's threadpool). */
const LOADED = [
	{
		what: 'a request whose page is hashed is not counted as still waiting',
		swr: 0,
		aging: 'read',
		steps: [
			'tick',
			'mode fail',
			'req p1',
			'mode gone',
			'req p1',
			'tick',
			'mode fail',
			'req p1',
			'tick',
			'req p1',
			'mode gone',
			'mode ok',
			'req p1'
		]
	},
	{
		what: 'a refresh that ends past its own freshness is let say so after its step',
		swr: 1,
		aging: 'put',
		steps: ['req p1', 'tick', 'req p1', 'tick', 'refresh_ends p1']
	},
	{
		what: 'a request after its edge refresh is out hands that refresh to FillLands before origin answered it',
		swr: 1,
		aging: 'read',
		steps: ['req p1', 'tick', 'req p2', 'evict', 'fill_lands', 'req p1']
	}
] as const;

for (const loaded of LOADED)
	it(`on a busy threadpool, ${loaded.what}`, async () => {
		const plan = plan_of();
		const name = (s: ReturnType<typeof step_of>) =>
			s.kind === 'mode' ? `mode ${s.m}` : 'p' in s ? `${s.kind} ${s.p}` : s.kind;
		const want = loaded.steps.join(';');
		const path = plan.walks.find(
			(w) =>
				plan.states[w[0]!]!.swr === loaded.swr &&
				plan.states[w[0]!]!.aging === loaded.aging &&
				w
					.slice(1, loaded.steps.length + 1)
					.map((x, i) => name(step_of(plan.states[w[i]!]!, plan.states[x]!)))
					.join(';') === want
		);
		expect(path).toBeDefined();
		// more jobs than the threadpool has threads (4 unless UV_THREADPOOL_SIZE says), each started
		// again as it ends: the page's digest waits behind them, as on a loaded runner
		let busy = true;
		const hog = () =>
			pbkdf2('x', 'y', 100_000, 32, 'sha256', () => {
				if (busy) hog();
			});
		for (let i = 0; i < 16; i++) hog();
		try {
			expect(await walks({ ...plan, walks: [path!] }, true)).toEqual([]);
		} finally {
			busy = false;
		}
	}, 1_200_000);
