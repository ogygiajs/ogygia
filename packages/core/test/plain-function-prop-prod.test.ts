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

describe('in a production build, a function held where the props walk did not look is refused (#2543)', () => {
	class Picks extends Array<number> {
		pick() {
			return this[0];
		}
	}
	const hidden = <T extends object>(v: T): T =>
		Object.defineProperty(v, 'onPick', { value: () => 1, enumerable: false });
	it.each([
		['a method on an Array subclass', () => Picks.from([1, 2])],
		['a non-enumerable function on an object', () => hidden({ id: 1 })],
		['a non-enumerable function on an array', () => hidden([1])],
		['a symbol-keyed function on an array', () => Object.assign([1], { [Symbol('cb')]: () => 1 })]
	])('%s is refused, naming the prop', (_, make) => {
		expect(() => prepare_region_props({ list: make() }, 'X')).toThrow(
			/island X: (?:prop `list` is a function|a function inside prop `list`)/
		);
	});
});
