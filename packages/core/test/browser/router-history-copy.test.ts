// AN ENTRY THE APP PUSHED WITH THE ROUTER'S STATE COPIED IS NOT THE ROUTER'S ENTRY (#2887). An app
// pushes `{ ...history.state, x: 1 }`, so the copy carries the router's id; the Navigation API's key
// tells the copy from the entry the id names. Where the browser has no Navigation API a copied state
// is the same bytes as its source, and the copy still reads as the router's entry (a known limit).
import { afterEach, expect, test } from 'vitest';
import { RouterHistory } from '../../src/runtime/router.ts';

const home = location.href;
const copy = new URL('?copy=1', home).href;
afterEach(() => history.replaceState(null, '', home));

type State = { ogygia?: unknown; x?: number };
const state = () => history.state as State;

test.skipIf(!globalThis.navigation)(
	"an entry pushed with the router's state copied is an entry of its own: reading the page on screen leaves the router's entry at its address (#2887)",
	() => {
		const h = new RouterHistory();
		h.start();
		const page = h.current;
		history.pushState({ ...history.state, x: 1 }, '', copy);
		const now = h.current;
		expect([now === page, page.url.href, now.url.href, state()]).toEqual([
			false,
			home,
			copy,
			{ ogygia: now.id, x: 1 }
		]);
	}
);

test.skipIf(!globalThis.navigation)(
	"a history state that names the router's entry while the browser is on a copy of it is not that entry (#2887)",
	() => {
		const h = new RouterHistory();
		h.start();
		const page = h.current;
		history.pushState({ ...history.state, x: 1 }, '', copy);
		expect(h.find(history.state)).toBe(null);
		expect(h.find({ ogygia: page.id })).toBe(null);
	}
);
