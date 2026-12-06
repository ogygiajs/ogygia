import { describe, expect, it } from 'vitest';
import { PATHS } from '../src/cli.ts';

describe('the pages the visitor walks', () => {
	it('leave out a page whose island fails on purpose, so islands-wake never has to excuse a real failure (#2385)', () => {
		expect(PATHS).not.toContain('/ctx-store-method/read');
	});

	it('keep the rest of the app, the planted page’s neighbours included', () => {
		expect(PATHS).toContain('/ctx-store-method');
		expect(PATHS).toContain('/');
	});
});
