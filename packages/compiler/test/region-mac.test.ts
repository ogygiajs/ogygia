import { describe, expect, it } from 'vitest';
import { createRawSnippet } from 'svelte';
import { createHash } from 'node:crypto';
import { sign, verify } from '../../core/src/server/hmac.ts';
import { encode_region_props } from '../../core/src/server/region-props.ts';
import { MAX_REGION_PROPS_LEN } from '../../core/src/server/endpoint.ts';
import { islandId } from '../src/region/transform.ts';
import { SnippetRender } from '../../core/src/snippet-render.ts';

SnippetRender.install();

describe('verify', () => {
	const secret = 'test-secret-key-16b';

	it('rejects non-hex signatures before compare', () => {
		const msg = 'a signed message';
		expect(verify(secret, msg, 'not-hex')).toBe(false);
		expect(verify(secret, msg, 'g'.repeat(64))).toBe(false);
		expect(verify(secret, msg, sign(secret, msg).toUpperCase())).toBe(false);
	});
});

describe('encode_region_props (SWR / defer mint bound)', () => {
	it('encodes plain props', () => {
		const p = encode_region_props({ n: 1 });
		expect(p).toBeTruthy();
		expect(p!.length).toBeGreaterThan(0);
		expect(p!.length).toBeLessThanOrEqual(MAX_REGION_PROPS_LEN);
	});

	it('freezes a bare snippet prop to a static region snippet (the boundary law) and encodes', () => {
		const snippet = createRawSnippet(() => ({ render: () => '<b>x</b>' }));
		expect(encode_region_props({ snippet })).not.toBeNull();
	});

	it('refuses a callback prop, naming the prop, instead of returning null (#2385)', () => {
		expect(() => encode_region_props({ fn: () => 1 })).toThrow(/prop `fn`[\s\S]*can't cross/);
		expect(() => encode_region_props({ on: { save: (v: unknown) => v } }, 'E')).toThrow(
			/region E: a function inside prop `on`/
		);
	});

	it('returns null for genuinely non-serializable props (symbols)', () => {
		expect(encode_region_props({ s: Symbol('nope') })).toBeNull();
	});

	it('returns null when b64 payload exceeds MAX_REGION_PROPS_LEN', () => {
		// A large string forces the b64url blob over the handle's length gate.
		const big = 'x'.repeat(MAX_REGION_PROPS_LEN);
		expect(encode_region_props({ big })).toBeNull();
	});
});

describe('islandId salt (P1-ID)', () => {
	it('matches unsalted legacy when salt is empty', () => {
		const legacy = createHash('md5')
			.update('src/routes/+page.svelte::0')
			.digest('hex')
			.slice(0, 12);
		expect(islandId('src/routes/+page.svelte', 0)).toBe(legacy);
	});

	it('diverges when salt is set', () => {
		expect(islandId('src/routes/+page.svelte', 0, 'secret')).not.toBe(
			islandId('src/routes/+page.svelte', 0)
		);
	});
});
