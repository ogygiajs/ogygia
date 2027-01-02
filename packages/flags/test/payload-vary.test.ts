// What a read of a flag's payload notes: the payload's own vary, at the fallback too, whenever an
// adapter could give another visitor another payload.
import { expect, test } from 'vitest';
import { defineAdapter, defineFlags, stored } from '../src/index.ts';
import { instance_of, payload_hash } from '../src/instance.ts';
import { testRequest } from '../src/testing.ts';

const SECRET = 'test-secret';
const text = {
	'~standard': {
		version: 1 as const,
		vendor: 'test',
		validate: (value: unknown) => ({ value: String(value) })
	}
};
const PAYLOAD = { value: text, fallback: 'everyone' };

const vendor = (request?: false) =>
	defineAdapter({
		name: 'vendor',
		decide: {
			local: true,
			...(request === false ? { request } : {}),
			needs: 'none',
			handles: { prefix: 'v-' },
			run: () => ({})
		}
	});

test('a payload read at its fallback notes the payload vary with the value a store walk recomputes', async () => {
	const flags = defineFlags({ id: 'pay-a', adapters: [vendor()] });
	const hero = flags.flag('v-hero', { control: 50, bold: 50 }, PAYLOAD);
	const t = testRequest(flags, { browser: 'browser-1' });
	expect((await flags.read(t.event, { hero: hero.withValue })).hero.value).toBe('everyone');
	const noted = t.varies().get(hero.withValue.vary);
	expect(noted).toEqual(expect.any(String));
	expect(await instance_of(flags).owner.recompute!(t.event.request, hero.withValue.vary)).toBe(
		noted
	);
});

test('a read of the variant alone notes no payload', async () => {
	const flags = defineFlags({ id: 'pay-b', adapters: [vendor()] });
	const hero = flags.flag('v-hero', { control: 50, bold: 50 }, PAYLOAD);
	const t = testRequest(flags, { browser: 'browser-1' });
	await flags.read(t.event, { hero, pick: hero.pick({ control: 1, bold: 2 }) });
	expect([...t.varies().keys()]).toEqual([hero.vary]);
});

test('a flag no adapter can answer has one payload, so its page is still keyed by what an edge computes', async () => {
	const flags = defineFlags({ id: 'pay-c', adapters: [vendor()] });
	const hero = flags.flag('hero', { control: 50, bold: 50 }, PAYLOAD);
	const t = testRequest(flags, { browser: 'browser-1' });
	await flags.read(t.event, { hero: hero.withValue });
	await flags.decisions(t.event, { hero });
	expect([...t.varies().keys()]).toEqual([hero.vary]);
});

test('a payload the same for everyone leaves an app-public page as the app set it', async () => {
	const flags = defineFlags({ id: 'pay-d', adapters: [vendor(false)] });
	const banner = flags.flag('v-banner', undefined, PAYLOAD as never) as unknown as {
		withValue: { vary: string };
	};
	const t = testRequest(flags, { browser: 'browser-1' });
	await flags.read(t.event, { banner: banner.withValue as never });
	expect(t.varies().has(banner.withValue.vary)).toBe(true);
	expect(t.headers().get('cache-control')).toBe('public, s-maxage=3600');
});

test("a decision of a stored assignment notes no payload, so an edge still keys its page by the visitor's og-a", async () => {
	const flags = defineFlags({ id: 'pay-e', adapters: [vendor(), stored({ secret: SECRET })] });
	const block = flags.assignment({
		name: 'v-block',
		variants: [
			{ id: 'a', weight: 50 },
			{ id: 'b', weight: 50 }
		]
	});
	const t = testRequest(flags, { browser: 'browser-1' });
	await flags.decisions(t.event, { block });
	expect([...t.varies().keys()]).toEqual([block.vary]);
});

test('a stored page at the fallback payload can still be refreshed: its payload vary needs no input of its own', () => {
	const flags = defineFlags({ id: 'pay-f', adapters: [vendor(), stored({ secret: SECRET })] });
	const hero = flags.flag('v-hero', { control: 50, bold: 50 }, PAYLOAD);
	const inst = instance_of(flags);
	const inputs = (value: string) => inst.owner.inputs!(hero.withValue.vary, value);
	expect(inst.owner.inputs!(hero.vary, 'bold')?.cookies).toHaveProperty('og-a');
	expect(inputs(payload_hash('everyone'))).toEqual({});
	expect(inputs(payload_hash('ada'))).toBeUndefined();
});
