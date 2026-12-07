import { expect, test } from 'vitest';
import { twin_measured_flags } from '../src/ofrep.ts';

test('twin', () => {
	expect(twin_measured_flags(2)).toBe(7);
	expect(twin_measured_flags(5)).toBe(16);
});
