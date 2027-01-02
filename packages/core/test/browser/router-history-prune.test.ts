// The router keeps one record per history entry it saw; a push after a Back drops the entries ahead,
// and the router lets their records go with them, so a long session does not keep every entry it
// ever visited (#2812). (With no Navigation API, a state names its entry by id alone, so what the
// router still holds shows in `find`; the Back is the router's own pop, as a real one would move the
// history every test frame shares.)
import { afterEach, expect, test, vi } from 'vitest';
import { RouterHistory } from '../../src/runtime/router.ts';

const home = location.href;
afterEach(() => {
	vi.unstubAllGlobals();
	history.replaceState(null, '', home);
});

test('a push after a Back lets go of the entry it dropped and keeps the rest', () => {
	vi.stubGlobal('navigation', undefined);
	const h = new RouterHistory();
	h.start();
	const first = h.current;
	const dropped = h.commit(new URL('?dropped=1', home), 'push');
	h.arrive(first);
	h.commit(new URL(home), 'pop', first);
	const next = h.commit(new URL('?next=1', home), 'push');
	expect(h.find({ ogygia: next.id })).toBe(next);
	expect(h.find({ ogygia: first.id })).toBe(first);
	expect(h.find({ ogygia: dropped.id })).toBeNull();
});
