// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000179597, 40 actions, faults: reorder, redirect, stall;
// #3275), shrunk to 3 actions. An island's press asks core's lazy hydrate code, whose dependency
// stalls and is cut by a 1 s outage: the browser keeps that dependency failed for the document's
// life, so only a reload can wake the island. Each retry of the hydrate code comes whole (timed as
// WebKit does: a response start, no status), so the loader reads its status with a `HEAD`, from a
// lazy chunk of its own (runtime/status-told.ts). A second outage cut that chunk's download too,
// and it was a plain `import()`: the browser kept it failed, every later status read told nothing,
// and the loader asked again and again and never said the page needs a reload. The island ended
// `island_load_failed`, asleep in a document only outages had touched:
// [islands-wake] at rest: https://app.test/remote-seed-gate/island-in-lake-silent: <ogygia-region
// … wake="visible" … data-og-woke="interaction"> showing "silent island in the lake: count is 0"
// The seed's second outage comes after that chunk now, so this is the ordering as a fixed script: one
// outage as a file the hydrate code imports is asked for, one as the status read's chunk is.
// (Needs the app built for the simulator; skipped otherwise.)
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { islands_wake } from '../../src/oracles.ts';
import { buttons, user_click } from '../../src/workload.ts';
import { World } from '../../src/world.ts';

const OUTPUT = fileURLToPath(
	new URL('../../../../apps/palaestra/.svelte-kit/output', import.meta.url)
);
const IMMUTABLE = `${OUTPUT}/client/_app/immutable`;
/** A seed whose browser times a download as WebKit does: a response start, no status. */
const SEED = 1000179597;
const OUTAGE_MS = 1_000;

const code_of = (file: string): string => readFileSync(`${IMMUTABLE}/${file}`, 'utf8');
/** The chunk that exports `name` in the build the run serves. */
const chunk_of = (name: string): string | undefined =>
	readdirSync(`${IMMUTABLE}/chunks`)
		.filter((f) => f.endsWith('.js'))
		.find((f) => new RegExp(`\\bas ${name}[,}]`).test(code_of(`chunks/${f}`)));
/** The chunks `code` imports as it loads. */
const imported = (code: string): string[] =>
	[...code.matchAll(/(?:from|import)"\.\/(?:chunks\/)?([\w-]+\.js)"/g)].map((m) => m[1]!);

describe.skipIf(!existsSync(`${OUTPUT}/server/index.js`))(
	'found: a status read an outage cut (#3275)',
	() => {
		it('a lazy chunk whose dependency an outage cut says once that the page needs a reload, even when the status read’s own download was cut too', async () => {
			const status_read = chunk_of('status_told');
			const hydrate = chunk_of('hydrate_island');
			const runtime = readdirSync(IMMUTABLE).find((f) => f.startsWith('og-runtime-'));
			expect(status_read, 'the build has the status read as a chunk of its own').toBeDefined();
			expect(hydrate, 'the build has the hydrate code as a chunk of its own').toBeDefined();
			const booted = imported(code_of(runtime!));
			const dependency = imported(code_of(`chunks/${hydrate}`)).find((f) => !booted.includes(f));
			const world = await World.make({
				seed: SEED,
				builds: [{ id: 'v1', output: OUTPUT }],
				idle: false
			});
			try {
				const tab = world.tab(world.visitor('alice'));
				const outage = (): void => {
					world.network.offline(tab.name, true);
					world.loop.add('sim', 'online', OUTAGE_MS, () => world.network.offline(tab.name, false));
				};
				const send = world.network.send.bind(world.network);
				const cut = new Set<string>();
				world.network.send = async (realm, request, handler, ended) => {
					const file = new URL(request.url).pathname.split('/').at(-1)!;
					if (cut.has(file) || (file !== dependency && file !== status_read))
						return send(realm, request, handler, ended);
					cut.add(file);
					if (file === status_read) {
						const answer = send(realm, request, handler, ended);
						outage();
						return answer;
					}
					// (the files asked with it come whole first: its request goes out late)
					world.loop.add('sim', 'outage', 20, outage);
					await new Promise<void>((asked) => world.loop.add('sim', 'late', 50, asked));
					return send(realm, request, handler, ended);
				};
				await world.go(tab, 'goto', '/remote-seed-gate/island-in-lake-silent');
				await world.quiesce();
				for (let press = 0; press < 2; press++) {
					user_click(buttons(tab)[0]!);
					await world.loop.run(30_000);
					await world.quiesce();
				}
				const lost = world.network.exchanges
					.filter((e) => e.status === 'offline' || e.lost === true)
					.map((e) => new URL(e.url).pathname.split('/').at(-1));
				expect(lost, 'the case it is for: a file the hydrate code imports broke offline').toContain(
					dependency
				);
				expect(lost, 'the case it is for: the status read’s download broke offline').toContain(
					status_read
				);
				expect(islands_wake(tab, world)).toBeNull();
				expect(
					[...tab.errors, ...tab.console].filter((l) => l.includes('/e/chunk_reload_needed'))
				).toHaveLength(1);
			} finally {
				await world.end();
			}
		}, 120_000);
	}
);
