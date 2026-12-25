// An adapter's `io` within one chain: `io.once`, `io.cookie` and the traits load, while the chain
// lasts and when it ends first.
import { expect, test, vi } from 'vitest';
import { defineAdapter, defineFlags, type AdapterIO, type FlagMetric } from '../src/index.ts';
import { testRequest } from '../src/testing.ts';
import { cookie_of } from '../src/util.ts';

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

test('an io.once asked after its chain ended rejects, and its work never runs', async () => {
	let kept: AdapterIO | undefined;
	const keeper = defineAdapter({
		name: 'keeper',
		context: {
			provides: ['seen'],
			run: (_identity, io) => {
				kept = io;
				return { seen: true };
			}
		}
	});
	const flags = defineFlags({ id: 'io-late', adapters: [keeper] } as never) as ReturnType<
		typeof defineFlags
	>;
	const vip = flags.flag('vip', (c) => ((c.traits as { seen?: boolean }).seen ? true : undefined));
	const t = testRequest(flags, { browser: 'browser-1' });
	expect((await flags.read(t.event, { vip })).vip).toBe(true);
	await t.end();
	let ran = false;
	await expect(
		kept!.once('late', async () => {
			ran = true;
			return 1;
		})
	).rejects.toThrow(/the chain ended before io\.once answered/);
	expect(ran).toBe(false);
});

/** An instance with one context adapter, `traits`, that reports its metrics to `metrics`. */
function with_traits(
	id: string,
	traits: Parameters<typeof defineAdapter>[0],
	metrics: FlagMetric[]
) {
	const flags = defineFlags({
		id,
		adapters: [traits],
		metrics: (m: FlagMetric) => void metrics.push(m)
	} as never) as ReturnType<typeof defineFlags>;
	const vip = flags.flag('vip', (c) =>
		(c.traits as { segments?: string[] }).segments ? true : undefined
	);
	return { flags, vip };
}

const context_metrics = (metrics: FlagMetric[]) =>
	metrics.filter((m) => m.kind === 'adapter' && m.capability === 'context');

test('a context adapter past its timeout adds no traits, reports a timeout metric, and the read decides without it', async () => {
	const metrics: FlagMetric[] = [];
	const slow = defineAdapter({
		name: 'slow-traits',
		context: {
			provides: ['segments'],
			timeout: 20,
			run: () => new Promise<{ segments: string[] }>(() => {})
		}
	});
	const { flags, vip } = with_traits('traits-slow', slow, metrics);
	const t = testRequest(flags, { browser: 'browser-1' });
	expect((await flags.read(t.event, { vip })).vip).toBe(false);
	await t.end();
	expect(context_metrics(metrics)).toEqual([
		expect.objectContaining({ adapter: 'slow-traits', outcome: 'timeout' })
	]);
});

test('a context adapter that throws is said as flags_adapter_failed with a failed metric, and the read decides without it', async () => {
	const metrics: FlagMetric[] = [];
	const broken = defineAdapter({
		name: 'broken-traits',
		context: {
			provides: ['segments'],
			run: async () => {
				throw new Error('the segments service is down');
			}
		}
	});
	const { flags, vip } = with_traits('traits-broken', broken, metrics);
	const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
	try {
		const t = testRequest(flags, { browser: 'browser-1' });
		expect((await flags.read(t.event, { vip })).vip).toBe(false);
		await t.end();
		expect(warn.mock.calls.flat().join(' ')).toMatch(/flags_adapter_failed/);
		expect(context_metrics(metrics)).toEqual([
			expect.objectContaining({ adapter: 'broken-traits', outcome: 'failed' })
		]);
	} finally {
		warn.mockRestore();
	}
});

test('a cookie whose value is not percent-encoding reads as written', () => {
	expect(cookie_of('seg=%E0%A4%A; other=1', 'seg')).toBe('%E0%A4%A');
	expect(cookie_of('seg=a%20b', 'seg')).toBe('a b');
});
