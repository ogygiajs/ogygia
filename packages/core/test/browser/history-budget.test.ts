import { describe, it } from 'vitest';

/** The history writes one test may make. */
const SHARE = 40;

/** Each test's writer: this file's frame, or the page's top frame, as another test file on the page
 *  spends the same budget. */
const WRITERS: ReadonlyArray<readonly [string, () => History]> = [
	['the page around this file', () => window.top!.history],
	['this file', () => history],
	['this file again', () => history]
];

describe('the page-wide history budget', () => {
	for (const [who, writer] of WRITERS)
		it(`${who}, writing one test's share, finds room in WebKit's 100 writes per 10 s`, () => {
			const h = writer();
			for (let i = 0; i < SHARE; i++) h.replaceState(h.state, '');
		});
});
