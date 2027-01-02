// FOUND BY THE ALWAYS-ON SIMULATOR (seeds 1000164492, 7 actions, and 1000201433, 29 actions; faults
// with tamper; #3215). On /remote-batch a changed byte in a remote query batch's answer renamed its
// top-level key (`{"type":"result","data":…}` came as `"dat\ufffd"`): still valid JSON, so Kit's
// remote client read the missing field and threw an uncaught
// `TypeError: Cannot read properties of undefined (reading '0')`. That is the network's change,
// not the app's: the page-errors oracle excuses a TypeError in a document a remote function's
// answer came to changed.
// Neither seed's run goes to the page any more, so this is the ordering as a fixed script. Since
// Svelte 5.61.1 the region's boundary catches that throw and ogygia says it with its code; an await
// outside one still says it bare, as the seeds' runs did, so both are judged.
// (Needs the app built for the simulator; skipped otherwise.)
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Exchange } from '../../src/network.ts';
import { page_errors } from '../../src/oracles.ts';
import { World } from '../../src/world.ts';

const OUTPUT = fileURLToPath(
	new URL('../../../../apps/palaestra/.svelte-kit/output', import.meta.url)
);
const THREW = "TypeError: Cannot read properties of undefined (reading '0')";

describe.skipIf(!existsSync(`${OUTPUT}/server/index.js`))(
	'found: a remote answer whose key a changed byte renamed (#3215)',
	() => {
		it('Kit’s remote client throwing on a changed answer is the network’s, not a page error', async () => {
			const world = await World.make({ seed: 1, builds: [{ id: 'v1', output: OUTPUT }] });
			try {
				const tab = world.tab(world.visitor('alice'));
				const send = world.network.send.bind(world.network);
				const changed: Exchange[] = [];
				world.network.send = async (realm, request, handler, ended) => {
					const answer = await send(realm, request, handler, ended);
					if (!/^\/_app\/remote\/.*\/getSquare$/.test(new URL(request.url).pathname)) return answer;
					const body = await answer.text();
					const renamed = body.replace('"data"', '"dat\ufffd"');
					const exchange = world.network.exchanges.findLast((e) => e.url === request.url);
					if (renamed !== body && exchange !== undefined) {
						exchange.tampered = true;
						changed.push(exchange);
					}
					return new Response(renamed, { status: answer.status, headers: answer.headers });
				};
				await world.go(tab, 'goto', '/remote-batch');
				await world.quiesce();
				expect(changed, 'the case it is for: a remote function’s answer came changed').toHaveLength(
					1
				);
				expect(
					tab.console.filter((l) => l.includes(THREW)),
					'the case it is for: Kit’s remote client threw on it'
				).toHaveLength(1);
				expect(page_errors(tab, world)).toBeNull();
				tab.errors.push(`unhandled: ${THREW}`);
				expect(page_errors(tab, world)).toBeNull();
				// the same words in a document whose answers came whole are the page's own error
				changed[0]!.tampered = false;
				expect(page_errors(tab, world)?.oracle).toBe('page-errors');
			} finally {
				await world.end();
			}
		}, 120_000);
	}
);
