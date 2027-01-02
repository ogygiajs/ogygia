// The salt of every region id is derived from the app's secret. A blank secret is no secret: a salt
// made from it would be the same in every app, so anyone could compute the ids it hides.
import { describe, expect, it } from 'vitest';
import { derive_id_salt } from '../src/server/hmac.ts';

describe('the region id salt', () => {
	it.each([
		['empty', ''],
		['spaces', '   '],
		['a tab and a line break', '\t\n']
	])('is never derived from a blank secret (%s)', (_name, secret) => {
		expect(() => derive_id_salt(secret)).toThrow(/blank secret/);
	});

	it('is the same 32 hex digits for one secret, and others for another', () => {
		const salt = derive_id_salt('a-secret-of-this-app');
		expect(salt).toMatch(/^[0-9a-f]{32}$/);
		expect(derive_id_salt('a-secret-of-this-app')).toBe(salt);
		expect(derive_id_salt('a-secret-of-another-app')).not.toBe(salt);
	});
});
