import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const CLAIMS = Symbol.for('ogygia.claims');

const ctx = (url: string, claims?: unknown) => {
	const request = new Request(url);
	if (claims) (request as unknown as Record<symbol, unknown>)[CLAIMS] = claims;
	return { request, url: new URL(url), cookies: { get: () => undefined } };
};

let warns: unknown[][];
beforeEach(() => {
	warns = [];
	vi.spyOn(console, 'warn').mockImplementation((...a: unknown[]) => {
		warns.push(a);
	});
	vi.resetModules();
});
afterEach(() => vi.restoreAllMocks());

const unprimed = () => warns.filter((a) => String(a[0]).includes('flags_source_unprimed'));

async function fresh() {
	const flags = await import('../src/index.ts');
	flags.decide({ source: () => ({}), overrides: () => true });
	return flags;
}

it('a read before priming that an override decides says flags_source_unprimed (#2910)', async () => {
	const { flag } = await fresh();
	const f = flag('up-override', 0);
	expect(f(ctx('http://s/x?og-exp=up-override:on'))).toBe(true);
	expect(unprimed()).toHaveLength(1);
});

it('a read before priming that a carried claim decides says flags_source_unprimed (#2910)', async () => {
	const { flag } = await fresh();
	const f = flag('up-carried', 0);
	expect(f(ctx('http://s/x', { experiments: { 'up-carried': 'on' } }))).toBe(true);
	expect(unprimed()).toHaveLength(1);
});

it('a value read before priming says flags_source_unprimed (#2910)', async () => {
	const { flag } = await fresh();
	const f = flag('up-value', 0, { fallback: 'none' });
	expect(f.value(ctx('http://s/x'))).toBe('none');
	expect(unprimed()).toHaveLength(1);
});
