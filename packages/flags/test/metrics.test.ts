// The `chain` metric (§17.3): at the session's end, with `lookup` true when the chain decided for a
// store walk (a vary owner's `recompute`).
import { expect, test } from 'vitest';
import { defineFlags } from '../src/index.ts';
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
