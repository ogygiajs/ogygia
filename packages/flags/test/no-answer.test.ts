// What a flag does where the thing it was asked of has nothing to say: a flag an OpenFeature
// provider does not define, a pick whose entry is null, a layer's visitor with no id.
import { expect, test } from 'vitest';
import { defineAdapter, defineFlags } from '../src/index.ts';
import { openfeature } from '../src/openfeature.ts';
import { testRequest } from '../src/testing.ts';

test('a flag the OpenFeature provider does not define is decided by its own split, not answered its default', async () => {
	const missing = async <T>(_key: string, value: T) => ({
		value,
		reason: 'ERROR',
		errorCode: 'FLAG_NOT_FOUND'
	});
	const flags = defineFlags({
		id: 'of-missing',
		adapters: [openfeature({ getBooleanDetails: missing, getStringDetails: missing })]
	});
	const rollout = flags.flag('rollout', 100);
	const hero = flags.flag('hero', { control: 0, bold: 100 });
	const t = testRequest(flags, { browser: 'browser-1' });
	expect(await flags.read(t.event, { rollout, hero })).toEqual({ rollout: true, hero: 'bold' });
	expect(t.decisions().map((d) => d.by)).toEqual(['rollout', 'weights']);
});

test("a pick whose entry for the variant is null gives null, not the control's entry", async () => {
	const flags = defineFlags({ id: 'pick-null', adapters: [] });
	const hero = flags.flag('hero', { control: 0, bold: 100 });
	const t = testRequest(flags, { browser: 'browser-1' });
	const { slot } = await flags.read(t.event, { slot: hero.pick({ control: 'plain', bold: null }) });
	expect(slot).toBeNull();
});

test('a visitor with no id is in no lane of a layer: every member reads control and runs no targeting', async () => {
	const asked: string[] = [];
	const flags = defineFlags({ id: 'no-id', adapters: [] });
	const home = flags.layer('home', { lanes: 2, identity: 'user' });
	const member = (name: string, lanes: [number, number]) =>
		home.experiment(name, {
			variants: { control: 0, bold: 100 },
			lanes,
			eligible: () => (asked.push(name), true)
		});
	const [a, b] = [member('a', [0, 1]), member('b', [1, 2])];
	const t = testRequest(flags, { browser: 'browser-1' });
	const d = await flags.decisions(t.event, { a, b });
	expect([d.a.variant, d.b.variant]).toEqual(['control', 'control']);
	expect([d.a.by, d.b.by]).toEqual(['no-identity', 'no-identity']);
	expect(asked).toEqual([]);
});

test("an exposure names the visitor's browser id and their sub, whichever the flag was decided on", async () => {
	const seen: object[] = [];
	const sink = defineAdapter({
		name: 'sink',
		track: { send: async (events) => void seen.push(...events) }
	});
	const flags = defineFlags({ id: 'exp-ids', adapters: [sink] });
	const hero = flags.experiment('hero', { variants: { control: 50, bold: 50 } });
	const t = testRequest(flags, { browser: 'browser-1', visitor: { sub: 'u1' } });
	await flags.read(t.event, { hero });
	expect(await t.end()).toMatchObject([{ identity: { sub: 'u1', vid: 'browser-1' } }]);
});
