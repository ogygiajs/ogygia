// An adapter's `io` within one chain: `io.once` and the traits load, while the chain lasts and
// when it ends first.
import { expect, test } from 'vitest';
import { defineAdapter, defineFlags } from '../src/index.ts';
import { testRequest } from '../src/testing.ts';

/** Two context adapters that each ask `io.once('segments', work)`, and a rule over their traits. */
function make(work: () => Promise<string[]>) {
	const audience = defineAdapter({
		name: 'audience',
		context: {
			provides: ['segments'],
			run: async (_identity, io) => ({ segments: await io.once('segments', work) })
		}
	});
	const tiers = defineAdapter({
		name: 'tiers',
		context: {
			provides: ['tier'],
			run: async (_identity, io) => ({
				tier: (await io.once('segments', work)).includes('vip') ? 'gold' : 'none'
			})
		}
	});
	const flags = defineFlags({ id: 'io', adapters: [audience, tiers] } as never) as ReturnType<
		typeof defineFlags
	>;
	const vip = flags.flag('vip', (c) =>
		(c.traits as { segments?: string[] }).segments?.includes('vip') ? true : undefined
	);
	return { flags, vip };
}

test('two adapters of one chain that ask io.once for one key run its work once, and the next chain runs it again', async () => {
	let runs = 0;
	const { flags, vip } = make(async () => {
		runs++;
		return ['vip'];
	});
	const t = testRequest(flags, { browser: 'browser-1' });
	expect((await flags.read(t.event, { vip })).vip).toBe(true);
	expect(runs).toBe(1);
	await t.end();
	const next = testRequest(flags, { browser: 'browser-1' });
	expect((await flags.read(next.event, { vip })).vip).toBe(true);
	expect(runs).toBe(2);
	await next.end();
});

test('a chain that ends while its traits and an io.once are loading answers its read from the floor and never waits for them', async () => {
	let release!: (segments: string[]) => void;
	const work = new Promise<string[]>((r) => (release = r));
	let asked!: () => void;
	const out = new Promise<void>((r) => (asked = r));
	const { flags, vip } = make(() => {
		asked();
		return work;
	});
	const t = testRequest(flags, { browser: 'browser-1' });
	const read = flags.read(t.event, { vip });
	await out;
	await t.end();
	expect((await read).vip).toBe(false);
	release(['vip']);
});
