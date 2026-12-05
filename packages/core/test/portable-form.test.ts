import { expect, it } from 'vitest';
import { fc } from '@ogygia/config/sim';
import { map_functions } from '../src/portable-form.ts';

const leaf = fc.oneof(
	fc.constant(Number.NaN),
	fc.integer(),
	fc.string(),
	fc.constant(null),
	fc.constant((x: unknown) => x)
);
const tree = fc.letrec((tie) => ({
	node: fc.oneof({ depthSize: 'small' }, leaf, tie('arr'), tie('plain'), tie('bare')),
	arr: fc.array(tie('node'), { maxLength: 3 }),
	plain: fc.dictionary(fc.string({ maxLength: 3 }), tie('node'), { maxKeys: 3 }),
	bare: fc
		.dictionary(fc.string({ maxLength: 3 }), tie('node'), { maxKeys: 3 })
		.map((d) => Object.assign(Object.create(null) as object, d))
})).node;

function same_shape(a: unknown, b: unknown): void {
	if (typeof a === 'function') return;
	if (!a || typeof a !== 'object') {
		expect(Object.is(a, b)).toBe(true);
		return;
	}
	expect(Object.getPrototypeOf(b)).toBe(Object.getPrototypeOf(a));
	expect(Reflect.ownKeys(b as object)).toEqual(Reflect.ownKeys(a));
	for (const k of Object.keys(a))
		same_shape((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]);
}

it('swapping the functions in a value keeps every object’s prototype and keys, and copies nothing a swap leaves alone (#2385)', () => {
	fc.assert(
		fc.property(tree, (value) => {
			same_shape(
				value,
				map_functions(value, (fn) => fn)
			);
			expect(map_functions(value, (fn) => fn)).toBe(value);
			same_shape(
				value,
				map_functions(value, () => 'x')
			);
		}),
		{ numRuns: 500 }
	);
});
