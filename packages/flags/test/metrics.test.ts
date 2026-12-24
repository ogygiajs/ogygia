// The `chain` metric (§17.3): at the session's end, with `lookup` true when the chain decided for a
// store walk (a vary owner's `recompute`).
import { expect, test, vi } from 'vitest';
import { defineAdapter, defineFlags } from '../src/index.ts';
import { instance_of } from '../src/instance.ts';
import { testRequest } from '../src/testing.ts';
import type { FlagMetric } from '../src/types.ts';

function make() {
	const metrics: FlagMetric[] = [];
	const flags = defineFlags({ id: 'chain', adapters: [], metrics: (m) => void metrics.push(m) });
	const hero = flags.flag('hero', { control: 50, bold: 50 });
	return { flags, hero, metrics };
}

const chains = (metrics: FlagMetric[]) => metrics.filter((m) => m.kind === 'chain');

test('a chain decided for a store walk reports lookup: true', async () => {
	const { flags, metrics } = make();
	const t = testRequest(flags, { browser: 'browser-1' });
	await instance_of(flags).owner.recompute!(t.event.request, 'flag@chain:hero');
	await t.end();
	expect(chains(metrics)).toEqual([expect.objectContaining({ decisions: 1, lookup: true })]);
});

test('a chain whose decisions only a render read reports lookup: false', async () => {
	const { flags, hero, metrics } = make();
	const t = testRequest(flags, { browser: 'browser-1' });
	await flags.read(t.event, { hero });
	await t.end();
	expect(chains(metrics)).toEqual([expect.objectContaining({ decisions: 1, lookup: false })]);
});

test('a chain whose budget ran out reports budgetSpent: true at its end', async () => {
	const metrics: FlagMetric[] = [];
	const slow = defineAdapter({
		name: 'slow',
		decide: {
			timeout: 100,
			run: (_q, _c, io) =>
				new Promise((_, reject) =>
					io.signal.addEventListener('abort', () => reject(new Error('aborted')))
				)
		}
	});
	const flags = defineFlags({
		id: 'spent',
		budget: 30,
		adapters: [slow],
		metrics: (m) => void metrics.push(m)
	});
	const a = flags.flag('a');
	const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
	try {
		const t = testRequest(flags, { browser: 'browser-1' });
		await flags.read(t.event, { a });
		await t.end();
		expect(chains(metrics)).toEqual([expect.objectContaining({ budgetSpent: true })]);
	} finally {
		warn.mockRestore();
	}
});

test('a metrics sink that throws is said once as flags_metrics_failed, and the reads go on', async () => {
	const flags = defineFlags({
		id: 'sink-throws',
		adapters: [],
		metrics: () => {
			throw new Error('the metrics sink is down');
		}
	});
	const hero = flags.flag('hero', { control: 50, bold: 50 });
	const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
	try {
		for (const browser of ['browser-1', 'browser-2']) {
			const t = testRequest(flags, { browser });
			expect(['control', 'bold']).toContain((await flags.read(t.event, { hero })).hero);
			await t.end();
		}
		expect(
			warn.mock.calls.filter((c) => String(c[0]).includes('flags_metrics_failed'))
		).toHaveLength(1);
	} finally {
		warn.mockRestore();
	}
});
