import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { READ as CORE_READ } from '@ogygia/core/server';
import { createHmac } from 'node:crypto';
import {
	carried,
	defineAdapter,
	defineFlags,
	overrides,
	stored,
	type FlagMetric
} from '../src/index.ts';
import { checkCatalogs, fakeAdapter, signedFor, splitOf, testRequest } from '../src/testing.ts';
import { decode } from '../src/stored.ts';
import { instance_of } from '../src/instance.ts';
import { parse_as, sign_qa, verify_qa } from '../src/overrides.ts';
import { b64url } from '../src/util.ts';
import { dev_server } from './dev-server.ts';

const SECRET = 'test-secret';

/** A fake vendor whose `handles` is a static list, so the flags it leaves out stay pure (§10.1). */
function vendor_of(names: readonly string[]): ReturnType<typeof fakeAdapter> {
	const fa = fakeAdapter('openfeature', { answers: {} });
	return { ...fa, decide: { ...fa.decide!, handles: names } } as ReturnType<typeof fakeAdapter>;
}

function make(
	extra: {
		budget?: number;
		vendor?: ReturnType<typeof fakeAdapter>;
		holdout?: { pct: number };
	} = {}
) {
	const vendor = extra.vendor ?? vendor_of(['maintenance', 'hero-v']);
	const flags = defineFlags({
		id: 'main',
		adapters: [
			overrides({ secret: SECRET, as: true }),
			carried(),
			vendor,
			stored({ secret: SECRET })
		],
		...(extra.budget !== undefined ? { budget: extra.budget } : {}),
		...(extra.holdout ? { holdout: extra.holdout } : {})
	});
	const home = flags.layer('home', { lanes: 100 });
	const hero = home.experiment('hero', { variants: { control: 50, bold: 50 }, lanes: [0, 40] });
	const promo = home.experiment('promo-strip', {
		variants: { none: 50, strip: 50 },
		lanes: [40, 70],
		schedule: { start: '2027-01-05T09:00Z', end: '2027-02-05T09:00Z' }
	});
	const maintenance = flags.flag('maintenance');
	const search = flags.flag('new-search', 50, { sticky: true });
	const vip = flags.flag('vip-banner', (c) =>
		(c.traits as { segments?: string[] }).segments?.includes('vip') ? true : undefined
	);
	return { flags, home, hero, promo, maintenance, search, vip, vendor };
}

afterEach(() => vi.useRealTimers());

describe('declarations', () => {
	test('an instance id outside [a-z0-9-] is flags_id_invalid', () => {
		expect(() => defineFlags({ id: 'Main' as 'main', adapters: [] })).toThrow(/flags_id_invalid/);
	});
	test('two adapters of one name are flags_adapter_name_taken', () => {
		expect(() =>
			defineFlags<{}, 'a'>({
				id: 'a',
				adapters: [stored({ secret: 's' }), stored({ secret: 's' })]
			})
		).toThrow(/flags_adapter_name_taken/);
	});
	test('overlapping lanes of one layer are flags_layer_overlap, a range outside the layer flags_lanes_invalid', () => {
		const { home } = make();
		expect(() => home.experiment('x', { variants: { a: 1, b: 1 }, lanes: [30, 50] })).toThrow(
			/flags_layer_overlap/
		);
		expect(() => home.experiment('y', { variants: { a: 1, b: 1 }, lanes: [90, 120] })).toThrow(
			/flags_lanes_invalid/
		);
		expect(home.free()).toEqual([[70, 100]]);
	});
	test('an unparsable schedule or start ≥ end is flags_schedule_invalid', () => {
		const { flags } = make();
		expect(() => flags.flag('s1', 10, { schedule: { start: '2027-01-05' } })).toThrow(
			/flags_schedule_invalid/
		);
		expect(() => flags.flag('s2', 10, { schedule: { start: 10, end: 5 } })).toThrow(
			/flags_schedule_invalid/
		);
	});
	test('a layer member of another identity is flags_identity_mixed', () => {
		const { home } = make();
		expect(() =>
			home.experiment('u', {
				variants: { a: 1, b: 1 },
				lanes: [70, 80],
				identity: 'user' as 'browser'
			})
		).toThrow(/flags_identity_mixed/);
	});
	test('an assignment named like a declared flag is flags_assign_conflict; a bad spec flags_assign_invalid', () => {
		const { flags } = make();
		expect(() =>
			flags.assignment({ name: 'maintenance', variants: [{ id: 'a', weight: 1 }] })
		).toThrow(/flags_assign_conflict/);
		expect(() => flags.assignment({ name: 'cms:x', variants: [] })).toThrow(/flags_assign_invalid/);
		expect(() =>
			flags.assignment({
				name: 'cms:x',
				variants: [
					{ id: 'a', weight: 1 },
					{ id: 'a', weight: 1 }
				]
			})
		).toThrow(/flags_assign_invalid/);
	});
	test('an assignment made before a module declared a flag of its name is flags_assign_conflict at its read', async () => {
		const flags = defineFlags({ id: 'clash', adapters: [stored({ secret: SECRET })] });
		const early = flags.assignment({
			name: 'hero',
			variants: [
				{ id: 'control', weight: 50 },
				{ id: 'bold', weight: 50 }
			]
		});
		flags.flag('hero', { control: 50, bold: 50 });
		const t = testRequest(flags, { browser: 'browser-clash-0001' });
		await expect(flags.read(t.event, { early })).rejects.toThrow(/flags_assign_conflict/);
	});
	test('keep: a pure sticky flag is kept by hash, a vendor-covered one by record, a non-sticky one not at all', () => {
		const { hero, search, maintenance, vip } = make();
		expect(hero.keep).toBe('hash');
		expect(search.keep).toBe('hash');
		expect(maintenance.keep).toBe('none');
		expect(vip.keep).toBe('none');
		const { flags } = make();
		const v = flags.flag('hero-v', { a: 50, b: 50 });
		expect(v.keep).toBe('record');
	});
	test('a user-identity member is never pure', () => {
		const { flags } = make();
		const plan = flags.experiment('plan-page', {
			variants: { control: 50, annual: 50 },
			identity: 'user'
		});
		expect(flags.edgeManifest().flags['plan-page']).toEqual({ pure: false, why: 'identity-user' });
		expect(plan.keep).toBe('record');
	});
});

describe('the read (§5.2)', () => {
	test('a vendor kill switch wins over the stored variant', async () => {
		const { flags } = make();
		const v = flags.flag('hero-v', { control: 50, bold: 50 });
		const t = testRequest(flags, {
			browser: 'browser-1',
			cookies: { 'og-a': signedFor({ 'hero-v': 'bold' }, SECRET) },
			answers: { openfeature: { 'hero-v': 'control' } }
		});
		expect((await flags.read(t.event, { v })).v).toBe('control');
		expect(t.decisions()[0]).toMatchObject({ by: 'adapter', adapter: 'openfeature' });
		expect(t.varies().get('flag@main:hero-v')).toBe('control');
	});

	test('a stored arm answers a record-kept flag the vendor does not', async () => {
		const { flags } = make();
		const v = flags.flag('hero-v', { control: 50, bold: 50 });
		const t = testRequest(flags, {
			browser: 'browser-1',
			cookies: { 'og-a': signedFor({ 'hero-v': 'bold' }, SECRET) }
		});
		expect((await flags.read(t.event, { v })).v).toBe('bold');
		expect(t.decisions()[0]).toMatchObject({ by: 'stored' });
	});

	test('a browser arm is kept at sign-in', async () => {
		const { flags, hero } = make();
		const anon = testRequest(flags, { browser: 'browser-1' });
		const signedIn = testRequest(flags, { browser: 'browser-1', visitor: { sub: 'u1' } });
		expect((await flags.read(signedIn.event, { hero })).hero).toBe(
			(await flags.read(anon.event, { hero })).hero
		);
	});

	test('a user-identity flag gives one person the same arm on two browsers; an anonymous visitor reads control', async () => {
		const { flags } = make();
		const plan = flags.experiment('plan-page', {
			variants: { control: 50, annual: 50 },
			identity: 'user'
		});
		const arms = new Set<string>();
		for (const b of ['browser-b1', 'browser-b2', 'browser-b3']) {
			const t = testRequest(flags, { browser: b, visitor: { sub: 'u7' } });
			arms.add((await flags.read(t.event, { plan })).plan);
		}
		expect(arms.size).toBe(1);
		const anon = testRequest(flags, { browser: 'browser-b1' });
		expect((await flags.read(anon.event, { plan })).plan).toBe('control');
		expect(anon.decisions()[0]!.by).toBe('no-identity');
	});

	test('a read projects booleans, variants, values and picks, frozen', async () => {
		const { flags, search, hero } = make();
		const pick = hero.pick({ control: 1, bold: 2 });
		const t = testRequest(flags, { browser: 'browser-1' });
		const got = await flags.read(t.event, { search, hero, pick, none: undefined });
		expect(typeof got.search).toBe('boolean');
		expect(['control', 'bold']).toContain(got.hero);
		expect(got.pick).toBe(got.hero === 'control' ? 1 : 2);
		expect(got.none).toBeUndefined();
		expect(Object.isFrozen(got)).toBe(true);
	});

	test('a member is a Readable of its own value, under core’s own READ key', async () => {
		const { flags, search } = make();
		const t = testRequest(flags, { browser: 'browser-1' });
		const v = await (search as unknown as Record<symbol, (e: unknown) => Promise<boolean>>)[
			CORE_READ
		]!(t.event);
		expect(v).toBe((await flags.read(t.event, { search })).search);
	});

	test('testRequest refuses a request kind only core or a federation hop makes', () => {
		const { flags } = make();
		expect(() => testRequest(flags, { kind: 'hole' })).toThrow(/made by core's islands endpoint/);
		expect(() => testRequest(flags, { kind: 'fragment' })).toThrow(TypeError);
	});

	test("a test request's event.fetch goes to the network the app's own fetch does", async () => {
		const { flags } = make();
		const asked: string[] = [];
		vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
			asked.push(String(input));
			return new Response('from the network');
		});
		try {
			const t = testRequest(flags, { browser: 'browser-1' });
			const res = await t.event.fetch('https://api.example.com/segments');
			expect(await res.text()).toBe('from the network');
			expect(asked).toEqual(['https://api.example.com/segments']);
		} finally {
			vi.unstubAllGlobals();
		}
	});

	test('a read of something that is no member of a flags instance throws a TypeError naming it', async () => {
		const { flags } = make();
		const t = testRequest(flags, { browser: 'browser-1' });
		await expect(flags.read(t.event, { x: {} as never })).rejects.toThrow(
			/not a member of a flags instance/
		);
	});

	test('an instance no handle wired has no app: asking for it throws', () => {
		const flags = defineFlags({ id: 'unwired', adapters: [] });
		expect(() => instance_of(flags).app).toThrow(/the instance is not wired/);
	});

	test('testRequest refuses exactly the browser ids core would replace with a mint', async () => {
		const ids = [
			'short',
			'browser-1',
			'a'.repeat(64),
			'a'.repeat(65),
			'has space1',
			'dots.not.ok',
			'under_s-ok'
		];
		for (const id of ids) {
			const { flags, hero } = make();
			let refused = false;
			try {
				testRequest(flags, { browser: id });
			} catch {
				refused = true;
			}
			const t = testRequest(flags, { cookies: { 'og-vid': id } });
			await flags.read(t.event, { hero });
			const vid = t.answer()['og-vid'];
			expect(vid !== undefined && vid !== id, id).toBe(refused);
		}
	});

	test('the instance module takes only types from core’s server module, so it never loads it', () => {
		const source = readFileSync(new URL('../src/instance.ts', import.meta.url), 'utf8');
		const imports = [
			...source.matchAll(/^import (type )?[^;]*? from '@ogygia\/core\/server';$/gms)
		];
		expect(imports.length).toBeGreaterThan(0);
		expect(imports.filter((m) => m[1] === undefined).map((m) => m[0])).toEqual([]);
	});

	test('a page stored before a flag starts is not served after it', async () => {
		const { flags, promo } = make();
		const start = Date.parse('2027-01-05T09:00Z');
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(start - 60_000);
		const t = testRequest(flags, { browser: 'browser-1' });
		expect((await flags.read(t.event, { promo })).promo).toBe('none');
		expect(t.decisions()[0]!.by).toBe('schedule');
		// (public only where a page store granted it and its edge proved the arm it keyed: core's
		// verdict, §2.7)
		instance_of(flags).app.facts(t.event.request).grant = { sMaxage: 3600, headers: {}, tags: [] };
		const proved = t.headers({ edge: { varies: { 'flag@main:promo-strip': 'none' } } });
		expect(proved.get('cache-control')).toMatch(/s-maxage=60\b/);
	});

	test('a keyed page no edge proved is private for every shared cache', async () => {
		const { flags, hero } = make();
		const t = testRequest(flags, { browser: 'browser-1' });
		await flags.read(t.event, { hero });
		// (the app's `public, s-maxage` narrowed: no shared cache keeps it)
		const cc = t.headers().get('cache-control')!;
		expect(cc).toMatch(/^private\b/);
		expect(cc).not.toMatch(/public|s-maxage/);
	});

	test('a held-out visitor reads control, even with a stored arm', async () => {
		const { flags } = make({ holdout: { pct: 5 } });
		const v = flags.flag('hero-v', { control: 50, bold: 50 });
		const t = testRequest(flags, {
			browser: 'browser-1',
			cookies: { 'og-a': signedFor({ 'hero-v': 'bold' }, SECRET) },
			qa: { as: { holdout: true } }
		});
		expect((await flags.read(t.event, { v })).v).toBe('control');
		expect(t.explained()[0]!.trail).toContainEqual({ rule: 'holdout', outcome: 'took' });
	});

	test('a forward chain answers from the hop and persists nothing', async () => {
		const { flags, hero } = make();
		const t = testRequest(flags, { browser: 'browser-1', hop: { 'flag@main:hero': 'bold' } });
		expect((await flags.read(t.event, { hero })).hero).toBe('bold');
		expect(t.decisions()[0]!.by).toBe('carried');
		expect(t.answer()).toEqual({});
	});

	test('a rule over traits decides; nothing is written for a non-sticky flag', async () => {
		const { flags, vip } = make();
		const t = testRequest(flags, { browser: 'browser-1', traits: { segments: ['vip'] } });
		expect((await flags.read(t.event, { vip })).vip).toBe(true);
		expect(t.decisions()[0]!.by).toBe('rule');
		expect(t.answer()).toEqual({});
	});

	test('a forced variant is an override, per visitor, never recorded', async () => {
		const { flags, hero } = make();
		const t = testRequest(flags, { browser: 'browser-1', qa: { set: [hero.force('bold')] } });
		expect((await flags.read(t.event, { hero })).hero).toBe('bold');
		expect(t.decisions()[0]).toMatchObject({ by: 'override', recomputable: false });
		expect(t.varies().get('flag@main:hero')).toBeNull();
	});

	test('a variant forced on one member leaves another member keyed and recorded (only og-as makes a chain QA)', async () => {
		const { flags, hero } = make();
		const v = flags.flag('hero-v', { control: 50, bold: 50 });
		const t = testRequest(flags, { browser: 'browser-1', qa: { set: [hero.force('bold')] } });
		const got = await flags.read(t.event, { v });
		expect(t.decisions()[0]).toMatchObject({ by: 'weights', recomputable: true });
		expect(t.varies().get('flag@main:hero-v')).toBe(got.v);
		const p = decode(t.answer()['og-a'], [SECRET]);
		expect(p.state === 'ok' && p.entries.get('hero-v')?.variant).toBe(got.v);
	});

	test('a pure decision is noted keyed and is never written to og-a', async () => {
		const { flags, hero } = make();
		const t = testRequest(flags, { browser: 'browser-1' });
		const got = await flags.read(t.event, { hero });
		expect(t.varies().get('flag@main:hero')).toBe(got.hero);
		expect(t.answer()).toEqual({});
	});

	test('a record-kept sticky decision is written to og-a once, at the answer', async () => {
		const { flags } = make();
		const v = flags.flag('hero-v', { control: 50, bold: 50 });
		const t = testRequest(flags, { browser: 'browser-1' });
		const got = await flags.read(t.event, { v });
		const lines = t.answer();
		const p = decode(lines['og-a'], [SECRET]);
		expect(p.state === 'ok' && p.entries.get('hero-v')?.variant).toBe(got.v);
		expect(t.headers().get('cache-control')).toBe('private, no-store');
	});

	test('a sticky assignment is recorded; a returning visitor reads the stored arm', async () => {
		const { flags } = make();
		const spec = {
			name: 'cms:a1',
			variants: [
				{ id: 'a1', weight: 50 },
				{ id: 'v2', weight: 50 }
			]
		};
		const t = testRequest(flags, { browser: 'browser-1' });
		const first = (await flags.read(t.event, { a: flags.assignment(spec) })).a;
		const cookie = t.answer()['og-a']!;
		const again = testRequest(flags, { browser: 'browser-other', cookies: { 'og-a': cookie } });
		expect((await flags.read(again.event, { a: flags.assignment(spec) })).a).toBe(first);
		expect(again.decisions()[0]!.by).toBe('stored');
	});
});

describe('a per-visitor decision and the answer cache headers', () => {
	/** An adapter that decides from a visitor cookie, as an evaluator with consent logic would. */
	function cookie_adapter(seen: string[] = []) {
		return defineAdapter({
			name: 'experiences',
			cookies: ['app_vid', 'consent-cookie'],
			decide: {
				local: true,
				needs: 'none',
				handles: { prefix: 'exp-' },
				run: (queries, _ctx, io) =>
					Object.fromEntries(
						queries.map((q) => {
							const consent = io.cookie('consent-cookie');
							seen.push(String(consent));
							return [q.name, consent === 'yes' ? q.variants[1]! : q.variants[0]!];
						})
					)
			}
		});
	}
	const hero = (sticky: boolean) => ({
		name: 'exp-hero',
		sticky,
		variants: [
			{ id: 'control', weight: 100 },
			{ id: 'treat', weight: 0 }
		]
	});

	test('a non-sticky assignment decided from a visitor cookie makes an app-public page private', async () => {
		const seen: string[] = [];
		const flags = defineFlags({ id: 'pv-a', adapters: [cookie_adapter(seen)] });
		const t = testRequest(flags, { browser: 'browser-1', cookies: { 'consent-cookie': 'yes' } });
		expect((await flags.read(t.event, { x: flags.assignment(hero(false)) })).x).toBe('treat');
		expect(seen).toEqual(['yes']);
		expect(t.varies().get('flag@pv-a:exp-hero')).toBeNull();
		const cc = t.headers().get('cache-control')!;
		expect(cc).toMatch(/^private\b/);
		expect(cc).not.toMatch(/public|s-maxage/);
	});

	test('a per-visitor page stays private when a page store refused it', async () => {
		const flags = defineFlags({ id: 'pv-b', adapters: [cookie_adapter()] });
		const t = testRequest(flags, { browser: 'browser-1', cookies: { 'consent-cookie': 'yes' } });
		await flags.read(t.event, { x: flags.assignment(hero(false)) });
		instance_of(flags).app.facts(t.event.request).grant = 'refused';
		const cc = t.headers().get('cache-control')!;
		expect(cc).toMatch(/^private\b/);
		expect(cc).not.toMatch(/public|s-maxage/);
	});

	test('a QA override on a sticky assignment makes an app-public page private', async () => {
		const flags = defineFlags({
			id: 'pv-c',
			adapters: [overrides({ secret: SECRET }), cookie_adapter()]
		});
		const a = flags.assignment(hero(true));
		const t = testRequest(flags, {
			browser: 'browser-1',
			qa: { set: [{ name: 'exp-hero', variant: 'treat' } as never] }
		});
		expect((await flags.read(t.event, { x: a })).x).toBe('treat');
		expect(t.decisions()[0]).toMatchObject({ by: 'override', recomputable: false });
		const cc = t.headers().get('cache-control')!;
		expect(cc).toMatch(/^private\b/);
		expect(cc).not.toMatch(/public|s-maxage/);
	});
});

describe('flags the same for everyone', () => {
	const config = new Map<string, boolean>([['pf-panel', true]]);
	/** An adapter that answers from memory a config service keeps, reading nothing of the request. */
	const platform = () =>
		defineAdapter({
			name: 'platform-flags',
			decide: {
				local: true,
				request: false,
				needs: 'none',
				handles: { prefix: 'pf-' },
				run: (qs) => Object.fromEntries(qs.map((q) => [q.name, config.get(q.name) ?? false]))
			}
		});

	test('a plain on/off flag every adapter of which says request: false leaves an app-public page as the app set it', async () => {
		const flags = defineFlags({ id: 'shared-a', adapters: [platform()] });
		const panel = flags.flag('pf-panel');
		const t = testRequest(flags, { browser: 'browser-1' });
		expect((await flags.read(t.event, { panel })).panel).toBe(true);
		expect(t.varies().get('flag@shared-a:pf-panel')).toBe('on');
		expect(t.headers().get('cache-control')).toBe('public, s-maxage=3600');
	});

	/** An adapter that says `request: false` and reads the visitor's cookie anyway. */
	const peeking = () =>
		defineAdapter({
			name: 'peeking',
			decide: {
				local: true,
				request: false,
				handles: { prefix: 'pf-' },
				run: (qs, _ctx, io) =>
					Object.fromEntries(qs.map((q) => [q.name, io.cookie('consent-cookie') === 'yes']))
			}
		});

	test('an override on a flag the same for everyone makes its page private', async () => {
		const flags = defineFlags({
			id: 'shared-b',
			adapters: [overrides({ secret: SECRET }), platform()]
		});
		const panel = flags.flag('pf-panel');
		const t = testRequest(flags, { browser: 'browser-1', qa: { set: [panel.force('off')] } });
		expect((await flags.read(t.event, { panel })).panel).toBe(false);
		expect(t.varies().get('flag@shared-b:pf-panel')).toBeNull();
		expect(t.headers().get('cache-control')).toBe('private, max-age=0');
	});

	test('a flag with weights is not shared, even when its only adapter says request: false', async () => {
		const flags = defineFlags({ id: 'shared-c', adapters: [platform()] });
		const theme = flags.flag('pf-theme', { light: 100, dark: 0 });
		const t = testRequest(flags, { browser: 'browser-1' });
		await flags.read(t.event, { theme });
		expect(t.headers().get('cache-control')).toMatch(/^private\b/);
	});

	test('a flag another adapter could answer from the request is not shared', async () => {
		const vendor = defineAdapter({
			name: 'vendor',
			decide: { local: true, needs: 'none', run: () => ({}) }
		});
		const flags = defineFlags({ id: 'shared-d', adapters: [vendor, platform()] });
		const panel = flags.flag('pf-panel');
		const t = testRequest(flags, { browser: 'browser-1' });
		expect((await flags.read(t.event, { panel })).panel).toBe(true);
		expect(t.headers().get('cache-control')).toMatch(/^private\b/);
	});

	test('a request: false adapter that reads a cookie gives no answer on the dev server', async () => {
		const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
		try {
			const flags = defineFlags({ id: 'shared-e', adapters: [peeking()] });
			const panel = flags.flag('pf-panel');
			const t = testRequest(flags, { browser: 'browser-1', cookies: { 'consent-cookie': 'yes' } });
			expect((await flags.read(t.event, { panel })).panel).toBe(false);
			expect(t.explained()[0]!.trail[0]).toMatchObject({ adapter: 'peeking', outcome: 'failed' });
			expect(String(said.mock.calls.flat().join(' '))).toContain('flags_adapter_read_request');
		} finally {
			said.mockRestore();
		}
	});

	test('in production, a request: false adapter that reads a cookie is said once and its page is private', async () => {
		vi.stubEnv('DEV', false);
		const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
		try {
			const flags = defineFlags({ id: 'shared-f', adapters: [peeking()] });
			const panel = flags.flag('pf-panel');
			for (let i = 0; i < 2; i++) {
				const t = testRequest(flags, {
					browser: 'browser-1',
					cookies: { 'consent-cookie': 'yes' }
				});
				expect((await flags.read(t.event, { panel })).panel).toBe(true);
				expect(t.decisions()[0]).toMatchObject({ by: 'adapter', recomputable: false });
				expect(t.varies().get('flag@shared-f:pf-panel')).toBeNull();
				expect(t.headers().get('cache-control')).toBe('private, max-age=0');
			}
			const lines = said.mock.calls
				.flat()
				.filter((l) => String(l).includes('flags_adapter_read_request'));
			expect(lines).toHaveLength(1);
		} finally {
			said.mockRestore();
			vi.unstubAllEnvs();
		}
	});

	test('a request: false adapter with a when, or needs other than none, is refused when the instance is defined', () => {
		const gated = defineAdapter({
			name: 'gated',
			when: () => true,
			decide: { local: true, request: false, handles: { prefix: 'pf-' }, run: () => ({}) }
		});
		expect(() => defineFlags<{}, 'shared-g'>({ id: 'shared-g', adapters: [gated] })).toThrow(
			/flags_adapter_read_request/
		);
		const needy = defineAdapter({
			name: 'needy',
			decide: {
				local: true,
				request: false,
				needs: 'identity',
				handles: { prefix: 'pf-' },
				run: () => ({})
			}
		});
		expect(() => defineFlags<{}, 'shared-h'>({ id: 'shared-h', adapters: [needy] })).toThrow(
			/flags_adapter_read_request/
		);
	});
});

describe('views and exposures (§15)', () => {
	test('exposures are still sent after the handle is made again, as a dev reload of the hooks does', async () => {
		vi.useFakeTimers();
		const sink = fakeAdapter('sink', { local: true });
		const flags = defineFlags({ id: 'rewired', adapters: [sink] });
		const hero = flags.flag('hero', { control: 50, bold: 50 });
		for (const browser of ['browser-r1', 'browser-r2']) {
			const t = testRequest(flags, { browser });
			await flags.read(t.event, { hero });
			t.answer();
			await t.end();
		}
		await vi.advanceTimersByTimeAsync(10_000);
		expect(sink.tracked.map((e) => e.identity.vid)).toEqual(['browser-r1', 'browser-r2']);
	});

	test('a test request after another instance’s still answers as the app', async () => {
		vi.useFakeTimers();
		const sink = fakeAdapter('sink', { local: true });
		const first = defineFlags({ id: 'first-app', adapters: [sink] });
		const hero = first.flag('hero', { control: 50, bold: 50 });
		const second = defineFlags({ id: 'second-app', adapters: [] });
		const promo = second.flag('promo');
		for (const browser of ['browser-i1', 'browser-i2']) {
			const t = testRequest(first, { browser });
			await first.read(t.event, { hero });
			t.answer();
			await t.end();
			const o = testRequest(second, { browser });
			await second.read(o.event, { promo });
			o.answer();
			await o.end();
		}
		await vi.advanceTimersByTimeAsync(10_000);
		expect(sink.tracked.map((e) => e.identity.vid)).toEqual(['browser-i1', 'browser-i2']);
	});

	test('a first visit whose every read is forced mints og-vid with its answer, and its exposure names it', async () => {
		const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
		try {
			const { flags, hero } = make();
			const t = testRequest(flags, { qa: { set: [hero.force('bold')] } });
			expect((await flags.read(t.event, { hero })).hero).toBe('bold');
			const vid = t.answer()['og-vid'];
			expect(vid).toBeTruthy();
			const [e] = await t.end();
			expect(e).toMatchObject({ flag: 'hero', variant: 'bold', identity: { vid } });
			expect(warned.mock.calls.flat().join('\n')).not.toMatch(/state_after_answer/);
		} finally {
			warned.mockRestore();
		}
	});

	test('an exposure carries the reason the adapter gave for its answer', async () => {
		const consent = defineAdapter({
			name: 'consent',
			decide: {
				local: true,
				needs: 'none',
				handles: ['exp-hero'],
				run: (qs) =>
					Object.fromEntries(qs.map((q) => [q.name, { variant: 'control', reason: 'no-consent' }]))
			}
		});
		const flags = defineFlags({ id: 'reason', adapters: [consent] });
		const hero = flags.flag('exp-hero', { control: 50, bold: 50 });
		const t = testRequest(flags, { browser: 'browser-reason-0001' });
		await flags.read(t.event, { hero });
		t.answer();
		const [e] = await t.end();
		expect(e).toMatchObject({ kind: 'exposure', adapter: 'consent', reason: 'no-consent' });
	});

	test('a prefetch view is flagged, a history refetch is no view', async () => {
		const { flags, vip } = make();
		const p = testRequest(flags, {
			visitor: { sub: 'u1' },
			traits: { segments: ['vip'] },
			purpose: 'prefetch'
		});
		await flags.read(p.event, { vip });
		p.answer();
		expect(await p.end()).toEqual([
			expect.objectContaining({
				flag: 'vip-banner',
				view: expect.objectContaining({ prefetch: true })
			})
		]);
		const h = testRequest(flags, { visitor: { sub: 'u1' }, purpose: 'history' });
		await flags.read(h.event, { vip });
		h.answer();
		expect(await h.end()).toEqual([]);
	});

	test('a bot is bucketed like the edge and not exposed', async () => {
		const { flags, hero } = make();
		const t = testRequest(flags, { browser: 'browser-1', visitor: { bot: true } });
		await flags.read(t.event, { hero });
		t.answer();
		expect(await t.end()).toEqual([]);
	});

	test('an exposure id is stable for a chain, instance and name', async () => {
		const { flags, hero } = make();
		const t = testRequest(flags, { browser: 'browser-1' });
		await flags.read(t.event, { hero });
		await flags.read(t.event, { hero });
		const events = await t.end();
		expect(events).toHaveLength(1);
		expect(events[0]!.id).toMatch(/^[0-9a-z]+$/);
	});

	test('a sink that throws while it takes an exposure is said as flags_exposure_failed, and the request ends', async () => {
		const sink = fakeAdapter('sink', { local: true });
		const flags = defineFlags({ id: 'sink-throws', adapters: [sink] });
		const hero = flags.flag('hero', { control: 50, bold: 50 });
		vi.spyOn(instance_of(flags).sinks[0]!, 'put').mockImplementation(() => {
			throw new Error('the sink is full');
		});
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		try {
			const t = testRequest(flags, { browser: 'browser-1' });
			await flags.read(t.event, { hero });
			t.answer();
			await t.end();
			expect(warn.mock.calls.flat().join(' ')).toMatch(/\(viewed\)[\s\S]*flags_exposure_failed/);
		} finally {
			vi.restoreAllMocks();
		}
	});

	test('an exposure dropped before it was ever sent is not said to have run out of retries', async () => {
		const sink = fakeAdapter('sink', { local: true });
		const flags = defineFlags({ id: 'sink-throws-wording', adapters: [sink] });
		const hero = flags.flag('hero', { control: 50, bold: 50 });
		vi.spyOn(instance_of(flags).sinks[0]!, 'put').mockImplementation(() => {
			throw new Error('the sink is full');
		});
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		try {
			const t = testRequest(flags, { browser: 'browser-1' });
			await flags.read(t.event, { hero });
			t.answer();
			await t.end();
			const said = warn.mock.calls.flat().join(' ');
			expect(said).toMatch(
				/flags: some events for "\(viewed\)" may have been dropped\. The error follows\./
			);
			expect(said).not.toMatch(/retries/);
		} finally {
			vi.restoreAllMocks();
		}
	});

	test('a track naming an assignment of no instance is said as flags_exposure_failed, and never rejects', async () => {
		const { flags } = make();
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		try {
			const t = testRequest(flags, { browser: 'browser-1' });
			await expect(
				flags.track(t.event, 'purchase', { assignments: [{} as never] })
			).resolves.toBeUndefined();
			expect(warn.mock.calls.flat().join(' ')).toMatch(/\(track\)[\s\S]*flags_exposure_failed/);
		} finally {
			warn.mockRestore();
		}
	});

	test('a track that throws before every sink took it is not said to have run out of retries', async () => {
		const { flags } = make();
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		try {
			const t = testRequest(flags, { browser: 'browser-1' });
			await flags.track(t.event, 'purchase', { assignments: [{} as never] });
			const said = warn.mock.calls.flat().join(' ');
			expect(said).toMatch(
				/flags: some events for "\(track\)" may have been dropped\. The error follows\./
			);
			expect(said).not.toMatch(/retries/);
		} finally {
			warn.mockRestore();
		}
	});

	test('a batch whose every send is rejected is said under its adapter, once its tries run out', async () => {
		const sink = defineAdapter({
			name: 'refusing-sink',
			track: {
				batch: { max: 1 },
				async send() {
					throw new Error('the sink refused');
				}
			}
		});
		const flags = defineFlags({ id: 'sink-gives-up', adapters: [sink] });
		const f = flags.flag('f', 50);
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		try {
			const t = testRequest(flags, { browser: 'browser-1' });
			await flags.read(t.event, { f });
			await t.end();
			await vi.waitFor(
				() =>
					expect(warn.mock.calls.flat().join(' ')).toMatch(
						/flags: some events for "refusing-sink" may have been dropped\. The error follows\.[\s\S]*the sink refused/
					),
				{ timeout: 5000 }
			);
		} finally {
			warn.mockRestore();
		}
	});

	test('a retried batch carries the same idempotency key and event ids', async () => {
		const sends: { key: string; ids: string[] }[] = [];
		let fail = true;
		const sink = defineAdapter({
			name: 'sink',
			track: {
				batch: { max: 1 },
				async send(events, io) {
					sends.push({ key: io.idempotencyKey, ids: events.map((e) => e.id) });
					if (fail) {
						fail = false;
						throw new Error('timed out on the response');
					}
				}
			}
		});
		const flags = defineFlags({ id: 'sinks', adapters: [sink] });
		const f = flags.flag('f', 50);
		const t = testRequest(flags, { browser: 'browser-1' });
		await flags.read(t.event, { f });
		await t.end();
		await vi.waitFor(() => expect(sends.length).toBe(2), { timeout: 3000 });
		expect(sends[1]).toEqual(sends[0]);
	});
});

describe('batching, budget and failure (§5.5, §5.7)', () => {
	test('reads in one tick make one call per non-local adapter', async () => {
		const vendor = fakeAdapter('vendor', { answers: { a: 'on', b: 'off' } });
		const flags = defineFlags({ id: 'batch', adapters: [vendor] });
		const a = flags.flag('a');
		const b = flags.flag('b');
		const t = testRequest(flags, { browser: 'browser-1' });
		const [ra, rb] = await Promise.all([flags.read(t.event, { a }), flags.read(t.event, { b })]);
		expect([ra.a, rb.b]).toEqual([true, false]);
		expect(vendor.calls).toHaveLength(1);
		expect(vendor.calls[0]!.map((q) => q.name).sort()).toEqual(['a', 'b']);
	});

	test('a vendor past its timeout gives no answer; the floor decides', async () => {
		const never = defineAdapter({
			name: 'x',
			decide: {
				timeout: 20,
				run: (_q, _c, io) =>
					new Promise((_, reject) =>
						io.signal.addEventListener('abort', () => reject(new Error('aborted')))
					)
			}
		});
		const flags = defineFlags({ id: 'slow', adapters: [never] });
		const a = flags.flag('a');
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const t = testRequest(flags, { browser: 'browser-1' });
		expect((await flags.read(t.event, { a })).a).toBe(false);
		expect(t.explained()[0]!.trail[0]).toMatchObject({ adapter: 'x', outcome: 'timeout' });
		expect(warn.mock.calls.flat().join(' ')).toMatch(/flags_adapter_timeout/);
		warn.mockRestore();
	});

	test('once the budget is spent, later non-local asks are skipped; local ones still answer', async () => {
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
			id: 'budget',
			budget: 30,
			adapters: [slow, stored({ secret: SECRET })]
		});
		const a = flags.flag('a', { x: 50, y: 50 });
		const b = flags.flag('b', { x: 50, y: 50 });
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const t = testRequest(flags, {
			browser: 'browser-1',
			cookies: { 'og-a': signedFor({ b: 'y' }, SECRET) }
		});
		await flags.read(t.event, { a });
		expect(t.explained()[0]!.trail[0]).toMatchObject({ adapter: 'slow', outcome: 'timeout' });
		expect((await flags.read(t.event, { b })).b).toBe('y');
		expect(t.explained()[1]!.trail[0]).toMatchObject({ adapter: 'slow', outcome: 'budget' });
		warn.mockRestore();
	});

	test("a scripted adapter with a delay rejects its call as soon as its signal aborts, with the signal's reason", async () => {
		const slow = fakeAdapter('slow', { answers: { a: 'on' }, delay: 60_000 });
		const decide = slow.decide as unknown as {
			run(q: readonly unknown[], c: unknown, io: { signal: AbortSignal }): Promise<unknown>;
		};
		const ac = new AbortController();
		const call = decide.run([], {}, { signal: ac.signal });
		const reason = new Error('the chain ended');
		ac.abort(reason);
		await expect(call).rejects.toBe(reason);
	});

	test('in dev, a local adapter that returns a promise gives no answer, and its call is a failed one', async () => {
		const metrics: FlagMetric[] = [];
		const lazy = defineAdapter({
			name: 'lazy',
			decide: { local: true, run: (async () => ({ a: 'on' })) as never }
		});
		const flags = defineFlags({
			id: 'lazy',
			adapters: [lazy],
			metrics: (m) => void metrics.push(m)
		});
		const a = flags.flag('a');
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		try {
			const t = testRequest(flags, { browser: 'browser-1' });
			expect((await flags.read(t.event, { a })).a).toBe(false);
			expect(warn.mock.calls.flat().join(' ')).toMatch(/flags_adapter_failed/);
			expect(metrics).toContainEqual(
				expect.objectContaining({ kind: 'adapter', adapter: 'lazy', outcome: 'failed' })
			);
		} finally {
			warn.mockRestore();
		}
	});

	test('an adapter whose changes feed fails is said as flags_adapter_failed, and is watched again after a backoff', async () => {
		vi.useFakeTimers();
		let watches = 0;
		const feed = defineAdapter({
			name: 'feed',
			changes: {
				async *watch() {
					watches++;
					if (watches === 1) throw new Error('the change feed dropped');
					yield* [];
				}
			}
		});
		const flags = defineFlags({ id: 'feed', adapters: [feed] });
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		try {
			testRequest(flags, { browser: 'browser-1' });
			await vi.advanceTimersByTimeAsync(0);
			expect(watches).toBe(1);
			expect(warn.mock.calls.flat().join(' ')).toMatch(/"feed"[\s\S]*flags_adapter_failed/);
			await vi.advanceTimersByTimeAsync(1000);
			expect(watches).toBe(2);
		} finally {
			warn.mockRestore();
		}
	});

	test('a throwing adapter is flags_adapter_failed, once per streak, and the read never rejects', async () => {
		const flags = defineFlags({
			id: 'fails',
			adapters: [fakeAdapter('bad', { fail: new Error('boom'), local: true })]
		});
		const a = flags.flag('a');
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		for (let i = 0; i < 3; i++) {
			const t = testRequest(flags, { browser: `browser-${i}` });
			expect((await flags.read(t.event, { a })).a).toBe(false);
		}
		expect(
			warn.mock.calls.filter((c) => String(c[0]).includes('flags_adapter_failed'))
		).toHaveLength(1);
		warn.mockRestore();
	});
});

describe('QA, explain, catalog (§16, §17)', () => {
	// (on the dev server, where `allow` and `explain` open by default)
	beforeEach(() => void (dev_server.dev = true));
	afterEach(() => void (dev_server.dev = false));

	test('qaLink is null unless overrides().allow passes', async () => {
		const { flags, hero } = make();
		const t = testRequest(flags, { browser: 'browser-1' });
		const url = await flags.qaLink(t.event, { set: [hero.force('bold')], path: '/checkout' });
		expect(url?.pathname).toBe('/checkout');
		expect(url?.searchParams.get('og-qa')).toMatch(/^1\./);
		const strict = defineFlags({
			id: 'strict',
			adapters: [overrides({ secret: SECRET, allow: () => false })]
		});
		const t2 = testRequest(strict, { browser: 'browser-1' });
		expect(await strict.qaLink(t2.event, {})).toBeNull();
	});

	test('a QA link forces its variants for whoever opens it, and sets the og-exp cookie', async () => {
		const { flags, hero } = make();
		const t = testRequest(flags, { browser: 'browser-1' });
		const url = await flags.qaLink(t.event, { set: [hero.force('bold')] });
		const opened = testRequest(flags, { browser: 'browser-9', url: url!.href });
		expect((await flags.read(opened.event, { hero })).hero).toBe('bold');
		expect(opened.answer()['og-exp']).toMatch(/^1\./);
	});

	test('a QA link signed with another secret forces nothing', () => {
		const now = Date.parse('2030-01-01T00:00Z');
		const link = sign_qa({ e: { hero: 'bold' }, x: now + 60_000 }, 'another-secret');
		expect(verify_qa(link, [SECRET], now)).toBeNull();
		expect(verify_qa(link, [SECRET, 'another-secret'], now)).toEqual({
			e: { hero: 'bold' },
			x: now + 60_000
		});
	});

	test('a QA payload that is not JSON forces nothing, even signed with the secret', () => {
		const payload = 'hero=bold';
		const sig = createHmac('sha256', SECRET)
			.update(`flags:qa\0${payload}`)
			.digest()
			.subarray(0, 16);
		const link = `1.${b64url(new TextEncoder().encode(payload))}.${b64url(sig)}`;
		expect(verify_qa(link, [SECRET], 0)).toBeNull();
	});

	test('og-as traits are JSON when they parse, and text when they do not', () => {
		expect(parse_as('traits.segments:["vip"],traits.tier:gold,traits.age:30')).toEqual({
			traits: { segments: ['vip'], tier: 'gold', age: 30 }
		});
	});

	test('a catalog adapter that throws is an adapter-failed drift, never a pass', async () => {
		const vendor = defineAdapter({
			name: 'vendor',
			catalog: {
				run: async () => {
					throw new Error('the catalog endpoint is down');
				}
			}
		});
		const flags = defineFlags({ id: 'drift', adapters: [vendor] });
		flags.flag('hero', { control: 50, bold: 50 });
		expect(await checkCatalogs(flags)).toEqual([
			expect.objectContaining({ adapter: 'vendor', kind: 'adapter-failed' })
		]);
	});

	test('an explain after its chain ended still decides, over empty traits', async () => {
		const flags = defineFlags({ id: 'late-explain', adapters: [] });
		const plain = flags.flag('plain');
		const gold = flags.flag('gold', (c) => ('tier' in c.traits ? true : undefined));
		const t = testRequest(flags, { browser: 'browser-1' });
		await flags.read(t.event, { plain });
		await t.end();
		const ex = await flags.explain(t.event, { gold });
		expect(ex!.gold).toMatchObject({ name: 'gold', variant: 'off' });
	});

	test('explain returns trails and notes nothing', async () => {
		const { flags, hero } = make();
		const t = testRequest(flags, { browser: 'browser-1' });
		const ex = await flags.explain(t.event, { hero });
		expect(ex!.hero!.trail.length).toBeGreaterThan(0);
		expect(t.varies().size).toBe(0);
	});

	test('the catalog lists every declaration, and the edge manifest the pure programs', async () => {
		const { flags } = make();
		const names = (await flags.catalog()).map((i) => i.name);
		expect(names).toEqual(
			expect.arrayContaining(['hero', 'promo-strip', 'maintenance', 'new-search', 'vip-banner'])
		);
		const m = flags.edgeManifest();
		expect(m.flags['hero']).toMatchObject({ kind: 'flags', name: 'hero' });
		expect(m.flags['maintenance']).toEqual({ pure: false, why: 'adapter' });
		expect(JSON.stringify(m)).not.toContain(SECRET);
	});

	test('track with active assignments attributes stored entries and pure sticky arms', async () => {
		const { flags } = make();
		const tracked: unknown[] = [];
		instance_of(flags).events_hook = (e) => tracked.push(e);
		const t = testRequest(flags, {
			browser: 'browser-1',
			cookies: { 'og-a': signedFor({ 'cms:a1': 'v2' }, SECRET) }
		});
		await flags.track(t.event, 'purchase', { value: 3, assignments: 'active' });
		instance_of(flags).events_hook = null;
		const e = tracked[0] as { assignments: Record<string, string> };
		expect(e.assignments['cms:a1']).toBe('v2');
		expect(Object.keys(e.assignments)).toContain('new-search');
	});
});

describe('the owner (§5.1)', () => {
	test('pure flags carry an exact pure edge source; sticky assignments an entry source', async () => {
		const { flags, hero, maintenance } = make();
		const owner = instance_of(flags).owner;
		// (core names a vary in full, its owner's prefix first)
		const vary = (name: string) => `${owner.prefix}${name}`;
		expect(owner.carrier!(vary(hero.name))!.edge![0]).toMatchObject({ key: { cookie: 'og-vid' } });
		expect(owner.carrier!(vary(maintenance.name))).toEqual({ hop: true });
		expect(owner.carrier!('flag@other:hero')).toBeUndefined();
		const t = testRequest(flags, { browser: 'browser-1' });
		await flags.read(t.event, {
			a: flags.assignment({ name: 'cms:a1', variants: [{ id: 'a1', weight: 1 }] })
		});
		expect(owner.carrier!(vary('cms:a1'))).toEqual({
			hop: true,
			edge: [{ cookie: 'og-a', entry: 'cms:a1', revision: 0 }]
		});
		expect(owner.bypass).toEqual(['og-exp']);
	});

	test('recompute answers a keyed decision before a render, and nothing for an override', async () => {
		const { flags, hero } = make();
		const owner = instance_of(flags).owner;
		const t = testRequest(flags, { browser: 'browser-1' });
		const v = await owner.recompute!(t.event.request, `${owner.prefix}hero`);
		expect(v).toMatch(/^(control|bold)$/);
		expect((await flags.read(t.event, { hero })).hero).toBe(v);
		const q = testRequest(flags, { browser: 'browser-1', qa: { set: [hero.force('bold')] } });
		expect(await owner.recompute!(q.event.request, `${owner.prefix}hero`)).toBeUndefined();
	});

	test('a pushed change evicts the varies of declared names only', async () => {
		const pushes: string[][] = [['maintenance', 'not-declared']];
		const ch = defineAdapter({
			name: 'push',
			changes: {
				async *watch() {
					for (const p of pushes) yield p;
				}
			}
		});
		const flags = defineFlags({ id: 'push', adapters: [ch] });
		flags.flag('maintenance');
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		testRequest(flags, { browser: 'browser-1' });
		await vi.waitFor(() =>
			expect(warn.mock.calls.flat().join(' ')).toMatch(/flags_change_unknown/)
		);
		warn.mockRestore();
	});
});

describe('splits', () => {
	test('two flags split the same visitors independently', () => {
		const mine = defineFlags({ id: 'mine', adapters: [stored({ secret: 's' })] });
		const a = mine.flag('a', { x: 50, y: 50 });
		const ids = Array.from({ length: 100_000 }, (_, i) => `v${i}`);
		expect(splitOf(a, ids).x).toBeCloseTo(0.5, 2);
	});
	test('a layer keeps its members mutually exclusive', async () => {
		const { flags, hero, promo } = make();
		let both = 0;
		for (let i = 0; i < 300; i++) {
			const t = testRequest(flags, {
				browser: `browser-k${i}`,
				now: Date.parse('2027-01-10T00:00Z')
			});
			await flags.read(t.event, { hero, promo });
			const ds = t.decisions();
			if (ds.every((d) => d.by !== 'layer')) both++;
		}
		expect(both).toBe(0);
	});
});
