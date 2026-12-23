// A hole capability's `seen` is signed in a field of its own, after a `smax` field that is there
// whenever `seen` is, empty or not.
import { expect, it } from 'vitest';
import { claim_fields, type RegionClaim } from '../src/server/hmac.ts';

const BASE: RegionClaim = {
	id: 'abcdef012345',
	payload: 'e30',
	session: '',
	ttl: '0',
	render: '',
	wakes: ''
};

it("a capability's seen and its smax never read as each other", () => {
	const seen_only = claim_fields({ ...BASE, seen: 'f:hero' });
	const smax_only = claim_fields({ ...BASE, smax: 'f:hero' });
	expect(seen_only).not.toEqual(smax_only);
	expect(seen_only.join('\n')).not.toBe(smax_only.join('\n'));
});

it('a capability with neither smax nor seen signs the fields it always did', () => {
	expect(claim_fields(BASE)).toEqual(['abcdef012345', 'e30', '', '0', '', '']);
});
