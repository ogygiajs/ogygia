import { expect, it } from 'vitest';
import { RESTORER_WAIT_MS } from '../src/runtime/router-nav.ts';

it('a navigation gives the page restorer 3 seconds before it loads the page in full', () => {
	expect(RESTORER_WAIT_MS).toBe(3000);
});
