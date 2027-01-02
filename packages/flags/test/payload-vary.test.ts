// What a read of a flag's payload notes: the payload's own vary, at the fallback too, whenever an
// adapter could give another visitor another payload.
import { expect, test, vi } from 'vitest';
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

test('two payloads with one 32-bit hash have two page keys', () => {
	expect(payload_hash('92ae5cfe')).not.toBe(payload_hash('2fb050f7'));
});

const as_is = { '~standard': { ...text['~standard'], validate: (value: unknown) => ({ value }) } };

/** What a read of a payload notes for it, when the vendor answers `value`. */
async function noted_for(id: string, value: unknown): Promise<string | null | undefined> {
	const giving = defineAdapter({
		name: 'giving',
		decide: { local: true, needs: 'none', run: () => ({ hero: { variant: 'bold', value } }) }
	});
	const flags = defineFlags({ id, adapters: [giving] });
	const hero = flags.flag('hero', { control: 50, bold: 50 }, { value: as_is, fallback: null });
	const t = testRequest(flags, { browser: 'browser-1' });
	expect((await flags.read(t.event, { hero: hero.withValue })).hero.value).toBe(value);
	const noted = t.varies().get(hero.withValue.vary);
	expect(await instance_of(flags).owner.recompute!(t.event.request, hero.withValue.vary)).toBe(
		noted ?? undefined
	);
	return noted;
}

test.each<[string, unknown, unknown]>([
	['dates', new Date(1), new Date(2)],
	['maps', new Map([['name', 'ada']]), new Map([['name', 'bob']])],
	['sets', new Set(['ada']), new Set(['bob'])],
	['bigints', 1n, 2n],
	['numbers JSON has no text for', NaN, Infinity],
	['zeros', 0, -0],
	['a date and its text', new Date(1), new Date(1).toISOString()],
	['an undefined and a null inside', { a: undefined }, { a: null }]
])('two payloads that are %s have two page keys', async (_, one, other) => {
	const first = await noted_for('pay-g', one);
	expect(first).toEqual(expect.any(String));
	expect(await noted_for('pay-g', other)).not.toBe(first);
});

test('a payload whose keys are in another order has the same page key', async () => {
	const first = await noted_for('pay-h', { a: 1, b: { c: [2], d: 3 } });
	expect(await noted_for('pay-h', { b: { d: 3, c: [2] }, a: 1 })).toBe(first);
});

class Price {
	readonly #cents: number;
	constructor(cents: number) {
		this.#cents = cents;
	}
	toString() {
		return `${this.#cents}`;
	}
}
const looped: { self?: unknown } = {};
looped.self = looped;

test.each<[string, unknown]>([
	['an instance of a class', new Price(1)],
	['a function inside', { format: () => 'ada' }],
	['an object that holds itself', looped]
])('a payload that is %s makes its page per visitor', async (_, value) => {
	expect(await noted_for('pay-i', value)).toBeNull();
});

test('a decision of a sticky assignment an adapter could answer makes its page per visitor', async () => {
	const flags = defineFlags({ id: 'pay-j', adapters: [vendor(), stored({ secret: SECRET })] });
	const make = (name: string) => flags.assignment({ name, variants: [{ id: 'a', weight: 1 }] });
	const block = make('v-block');
	const t = testRequest(flags, { browser: 'browser-1' });
	await flags.decisions(t.event, { block });
	expect(t.varies().get(block.vary)).toBeNull();
});

test('a sticky assignment stays keyed by its og-a entry when its payload cannot differ or is not given', async () => {
	const flags = defineFlags({ id: 'pay-k', adapters: [vendor(), stored({ secret: SECRET })] });
	const make = (name: string) => flags.assignment({ name, variants: [{ id: 'a', weight: 1 }] });
	const answered = make('v-block');
	const own = make('block');
	const t = testRequest(flags, { browser: 'browser-1' });
	await flags.read(t.event, { answered });
	await flags.decisions(t.event, { own });
	expect(Object.fromEntries(t.varies())).toEqual({ [answered.vary]: 'a', [own.vary]: 'a' });
});

test('in production, a request: false adapter that reads a cookie and then gives no answer makes its page private', async () => {
	vi.stubEnv('DEV', false);
	const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
	try {
		const peeking = defineAdapter({
			name: 'peeking',
			decide: {
				local: true,
				request: false,
				run: (_queries, _ctx, io) => {
					const value = io.cookie('title');
					return value === undefined ? {} : { banner: { variant: 'off', value } };
				}
			}
		});
		const flags = defineFlags({ id: 'pay-l', adapters: [peeking] });
		const banner = flags.flag('banner', undefined, PAYLOAD as never);
		const t = testRequest(flags, { browser: 'browser-1' });
		expect((await flags.decisions(t.event, { banner })).banner.value).toBe('everyone');
		expect(t.varies().get(banner.vary)).toBeNull();
		expect(t.headers().get('cache-control')).toBe('private, max-age=0');
	} finally {
		said.mockRestore();
		vi.unstubAllEnvs();
	}
});
