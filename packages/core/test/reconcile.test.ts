/**
 * Reconciler R0 — region signature + props-fingerprint (the pure identity core).
 */
import { describe, it, expect } from 'vitest';
import { fnv1a, endpoint_key, signature_of, fingerprint_of } from '../src/runtime/reconcile.ts';

describe('fnv1a', () => {
	it('is deterministic and change-sensitive', () => {
		expect(fnv1a('abc')).toBe(fnv1a('abc'));
		expect(fnv1a('abc')).not.toBe(fnv1a('abd'));
		expect(fnv1a('')).toMatch(/^[0-9a-f]{16}$/);
	});
});

describe('endpoint_key — strips the volatile exp/sig tail', () => {
	it('keeps id+props, drops exp+sig (so two renders of one region match)', () => {
		const a = '/__ogygia__?id=7c4a&props=W3si&exp=2102576359&sig=e884472d95';
		const b = '/__ogygia__?id=7c4a&props=W3si&exp=9999999999&sig=ffffffffff';
		expect(endpoint_key(a)).toBe(endpoint_key(b)); // same region, later render
		expect(endpoint_key(a)).toBe('/__ogygia__?id=7c4a&props=W3si');
	});
});

describe('signature_of — the match key (which slot)', () => {
	it('same entry+endpoint-id → same signature across renders', () => {
		const s1 = signature_of('./chunk.abc.js', '/__ogygia__?id=1&props=X&exp=1&sig=a');
		const s2 = signature_of('./chunk.abc.js', '/__ogygia__?id=1&props=X&exp=2&sig=b');
		expect(s1).toBe(s2);
	});
	it('different component → different signature', () => {
		expect(signature_of('./a.js', '')).not.toBe(signature_of('./b.js', ''));
	});
});

describe('fingerprint_of — the change key (did inputs change)', () => {
	it('changes when the props seed changes (→ PATCH)', () => {
		expect(fingerprint_of('./a.js', '', '["seed",1]')).not.toBe(
			fingerprint_of('./a.js', '', '["seed",2]')
		);
	});
	it('ignores exp/sig rotation in the endpoint (not an input change)', () => {
		const fp1 = fingerprint_of('', '/__ogygia__?id=1&props=X&exp=1&sig=a', '');
		const fp2 = fingerprint_of('', '/__ogygia__?id=1&props=X&exp=2&sig=b', '');
		expect(fp1).toBe(fp2);
	});
});
