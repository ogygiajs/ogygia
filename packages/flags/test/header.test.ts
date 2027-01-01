// The `header` option (§15.2) and the chain's Server-Timing entry (§17.1): every answer that read
// the instance's varies says what it was rendered with.
import { afterEach, describe, expect, test, vi } from 'vitest';
import { defineFlags, overrides } from '../src/index.ts';
import { testRequest } from '../src/testing.ts';

const SECRET = 'test-secret';

function make(header?: string | false) {
	const flags = defineFlags({
		id: 'main',
		adapters: [overrides({ secret: SECRET, as: true })],
		...(header !== undefined ? { header } : {})
	});
	const hero = flags.flag('hero', { control: 50, bold: 50 });
	const promo = flags.flag('promo', 100);
	const a1 = flags.assignment({
		name: 'cms:a1',
		variants: [
			{ id: 'v1', weight: 1 },
			{ id: 'v2', weight: 1 }
		]
	});
	return { flags, hero, promo, a1 };
}

afterEach(() => vi.unstubAllEnvs());

describe('the header option', () => {
	test('an answer that read flags carries the header: each name without the prefix, with its variant', async () => {
		const { flags, hero, promo } = make('og-variants');
		const t = testRequest(flags, { browser: 'browser-1' });
		const r = await flags.read(t.event, { hero, promo });
		expect(t.headers().get('og-variants')).toBe(`hero=${r.hero}, promo=on`);
	});

	test('an assignment member is listed by its name', async () => {
		const { flags, a1 } = make('og-variants');
		const t = testRequest(flags, { browser: 'browser-1' });
		const r = await flags.read(t.event, { a1 });
		expect(t.headers().get('og-variants')).toBe(`cms:a1=${r.a1}`);
	});

	test('a forced variant (a per-visitor read) is listed with the variant it answered', async () => {
		const { flags, hero } = make('og-variants');
		const t = testRequest(flags, { browser: 'browser-1', qa: { set: [hero.force('bold')] } });
		await flags.read(t.event, { hero });
		expect(t.headers().get('og-variants')).toBe('hero=bold');
	});

	test('an answer that read no flag carries no header', async () => {
		const { flags } = make('og-variants');
		const t = testRequest(flags, { browser: 'browser-1' });
		expect(t.headers().has('og-variants')).toBe(false);
	});

	test('without the option, no answer carries it', async () => {
		const { flags, hero } = make();
		const t = testRequest(flags, { browser: 'browser-1' });
		await flags.read(t.event, { hero });
		expect([...t.headers().keys()].some((k) => k.includes('variants'))).toBe(false);
	});

	test('the header leaves the verdict as it was: a keyed answer no edge proved is still private', async () => {
		const { flags, hero } = make('og-variants');
		const t = testRequest(flags, { browser: 'browser-1' });
		await flags.read(t.event, { hero });
		expect(t.headers().get('cache-control')).toMatch(/^private\b/);
	});

	test('a header name outside the token charset is flags_name_invalid', () => {
		expect(() => make('og variants')).toThrow(/flags_name_invalid/);
	});
});

describe('Server-Timing', () => {
	test('in dev, an answer that read flags carries the chain ms and each decision', async () => {
		const { flags, hero } = make();
		const t = testRequest(flags, { browser: 'browser-1' });
		const r = await flags.read(t.event, { hero });
		const st = t.headers().get('server-timing') ?? '';
		expect(st).toMatch(/^flags;dur=\d+(\.\d)?;desc="hero=\w+ by \w+"$/);
		expect(st).toContain(`hero=${r.hero} by `);
	});

	test('in production, only with the header option, and without desc', async () => {
		vi.stubEnv('DEV', false);
		const off = make();
		const t1 = testRequest(off.flags, { browser: 'browser-1' });
		await off.flags.read(t1.event, { hero: off.hero });
		expect(t1.headers().has('server-timing')).toBe(false);

		const on = make('og-variants');
		const t2 = testRequest(on.flags, { browser: 'browser-1' });
		await on.flags.read(t2.event, { hero: on.hero });
		expect(t2.headers().get('server-timing')).toMatch(/^flags;dur=\d+(\.\d)?$/);
	});
});
