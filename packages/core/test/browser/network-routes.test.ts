import { expect } from 'vitest';
import { commands } from 'vitest/browser';
import { it_with_network_routes } from './_browsers.ts';

declare module 'vitest/browser' {
	interface BrowserCommands {
		drop_downloads(path: string, times: number): Promise<void>;
		keep_downloads(path: string): Promise<void>;
	}
}

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** Loads kept in flight at once while the rule goes on and off: one per lane. */
const LANES = 32;

it_with_network_routes(
	'module loads in flight while a network rule goes on and comes off again all land (Chromium once stranded one, and an island waiting on its graph never woke)',
	async () => {
		let stop = false;
		let started = 0;
		let open = 0;
		const load = (lane: number) => {
			started++;
			open++;
			const done = () => void open--;
			const loading = import(/* @vite-ignore */ `/src/ref-sink.ts?lane=${lane}-${started}`);
			loading.then(done, done);
			return loading;
		};
		const loads: Promise<unknown>[] = [];
		// @why Playwright drops a request it still holds once 10 000 newer ones have passed, and a route answered after that rejects outside the test; each lane starts its next load only once its last one lands, so loads never pile up on a slow runner (test: network-routes.test.ts › module loads in flight while a network rule goes on and comes off again all land (Chromium once stranded one, and an island waiting on its graph never woke))
		const load_in_turn = async (lane: number) => {
			while (!stop) {
				const loading = load(lane);
				loads.push(loading);
				await Promise.allSettled([loading]);
			}
		};
		for (let lane = 0; lane < LANES; lane++) void load_in_turn(lane);
		for (let i = 0; i < 150; i++) {
			await commands.drop_downloads('/network-routes-matches-nothing', 0);
			await commands.keep_downloads('/network-routes-matches-nothing');
		}
		stop = true;
		await Promise.race([Promise.allSettled(loads), pause(30_000)]);
		expect(started).toBeGreaterThan(0);
		expect({ never_landed: open }).toEqual({ never_landed: 0 });
	},
	120_000
);
