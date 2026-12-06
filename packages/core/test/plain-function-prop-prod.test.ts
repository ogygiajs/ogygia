import { describe, expect, it, vi } from 'vitest';

vi.mock('esm-env', async (original) => ({ ...(await original<object>()), DEV: false }));
const { prepare_region_props } = await import('../src/region-snippet.ts');

describe('in a production build, a callback kept on an array is refused (#2385, decision 147)', () => {
	const list = () => Object.assign(['a', 'b'], { onPick: () => 1 });

	it('in a tree that is otherwise plain JSON', () => {
		expect(() => prepare_region_props({ list: list() }, 'X')).toThrow(
			/island X: prop `list` is a function|island X: a function inside prop `list`/
		);
	});

	it('beside a Date elsewhere in the props, the same way', () => {
		expect(() => prepare_region_props({ list: list(), when: new Date(0) }, 'X')).toThrow(
			/island X: prop `list` is a function|island X: a function inside prop `list`/
		);
	});
});
