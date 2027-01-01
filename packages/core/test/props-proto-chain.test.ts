import { afterEach, describe, expect, it, vi } from 'vitest';
import { fc } from '@ogygia/config/sim';
import { prepare_region_props } from '../src/region-snippet.ts';
import { PropsWire } from '../src/server/props-wire.ts';
import { devalue_text } from '../src/server/devalue-text.ts';
import { json_node, measure, MeasureMemo } from '../src/seed-refs.ts';
import { store_methods } from '../src/store-transport.ts';

const wire_of = (v: unknown): string =>
	new PropsWire(prepare_region_props({ v }, 'Probe'), 'Probe').wire(null).text;

const CODED = /^\[ogygia\][\s\S]*prop `v`/;
const LOUD = /^\[ogygia\] island "?Probe/;

type Base = {
	make: () => object;
	own: object | null;
	tagged: boolean;
	refused?: true;
};

const BASES: Record<string, Base> = {
	array: { make: () => [1], own: Array.prototype, tagged: false },
	typed: { make: () => new Uint8Array([2]), own: Uint8Array.prototype, tagged: true },
	map: { make: () => new Map([['a', 1]]), own: Map.prototype, tagged: true },
	set: { make: () => new Set([1]), own: Set.prototype, tagged: true },
	date: { make: () => new Date(0), own: Date.prototype, tagged: true },
	regexp: { make: () => /a/g, own: RegExp.prototype, tagged: true },
	error: {
		make: () => new TypeError('x'),
		own: TypeError.prototype,
		tagged: true,
		refused: true
	},
	number_box: { make: () => Object(1) as object, own: Number.prototype, tagged: true },
	string_box: { make: () => Object('ab') as object, own: String.prototype, tagged: true },
	boolean_box: { make: () => Object(true) as object, own: Boolean.prototype, tagged: true },
	bigint_box: { make: () => Object(1n) as object, own: BigInt.prototype, tagged: true },
	plain: { make: () => ({ a: 1 }), own: Object.prototype, tagged: false },
	bare: {
		make: () => Object.assign(Object.create(null) as object, { a: 1 }),
		own: null,
		tagged: false
	},
	array_subclass: {
		make: () => class Picks extends Array<number> {}.from([1]),
		own: Array.prototype,
		tagged: false
	},
	map_subclass: {
		make: () => new (class Table extends Map<string, number> {})([['a', 1]]),
		own: Map.prototype,
		tagged: true
	}
};

const LAYERS: Record<string, () => object> = {
	array: () => [],
	typed: () => new Uint8Array(0),
	bare: () => Object.create(null) as object,
	plain: () => ({}),
	map: () => new Map(),
	set: () => new Set(),
	array_like: () => Object.create(Array.prototype) as object
};

const HOLDS = ['nothing', 'value', 'hidden', 'getter', 'setter', 'symbol'] as const;
type Holds = (typeof HOLDS)[number];

function hold(layer: object, holds: Holds): object {
	const fn = (): number => 1;
	switch (holds) {
		case 'nothing':
			return layer;
		case 'value':
			return Object.assign(layer, { m: fn });
		case 'hidden':
			return Object.defineProperty(layer, 'm', { value: fn, enumerable: false });
		case 'getter':
			return Object.defineProperty(layer, 'm', { get: fn });
		case 'setter':
			return Object.defineProperty(layer, 'm', { set: fn });
		case 'symbol':
			return Object.assign(layer, { [Symbol('m')]: fn });
	}
}

const ENDS = ['own', 'object', 'null', 'array'] as const;

const shape = fc.record({
	base: fc.constantFrom(...Object.keys(BASES)),
	layers: fc.array(
		fc.record({ kind: fc.constantFrom(...Object.keys(LAYERS)), holds: fc.constantFrom(...HOLDS) }),
		{ minLength: 0, maxLength: 3 }
	),
	end: fc.constantFrom(...ENDS)
});

type Shape = typeof shape extends fc.Arbitrary<infer T> ? T : never;

function build(s: Shape): {
	value: object;
	holds_fn: boolean;
	brand_lost: boolean;
	untouched: boolean;
} {
	const base = BASES[s.base];
	const end = { own: base.own, object: Object.prototype, null: null, array: Array.prototype }[
		s.end
	];
	let next: object | null = end;
	for (let i = s.layers.length - 1; i >= 0; i--) {
		const layer = hold(LAYERS[s.layers[i].kind](), s.layers[i].holds);
		next = Object.setPrototypeOf(layer, next) as object;
	}
	const value = base.make();
	const natural = Object.getPrototypeOf(value) as object;
	if (natural === base.own) Object.setPrototypeOf(value, next);
	else Object.setPrototypeOf(natural, next);
	return {
		value,
		holds_fn: s.layers.some((l) => l.holds !== 'nothing'),
		brand_lost: base.tagged && end !== base.own,
		untouched: s.layers.length === 0 && s.end === 'own' && base.refused !== true
	};
}

describe('the props check walks the real prototype chain of every value (#2570)', () => {
	it('an array used as an array’s prototype is refused for its function, naming the prop', () => {
		const fn = (): number => 1;
		const v = Object.setPrototypeOf([1], Object.assign([], { m: fn })) as number[];
		expect(() => wire_of(v)).toThrow(CODED);
	});

	it('a Map whose prototype is a null-prototype object is refused, never crossing as an empty object', () => {
		const v = Object.setPrototypeOf(new Map([['a', 1]]), Object.create(null) as object) as object;
		expect(() => wire_of(v)).toThrow(CODED);
	});

	const LOST: readonly [string, () => object][] = [
		['a Map', () => new Map([['a', 1]])],
		['a Set', () => new Set([1])],
		['a Date', () => new Date(0)],
		['a typed array', () => new Uint8Array([7])],
		['a RegExp', () => /a/g],
		['an Error', () => new TypeError('x')],
		['a boxed number', () => Object(1) as object],
		['a boxed string', () => Object('ab') as object],
		['a boxed boolean', () => Object(true) as object],
		['a boxed bigint', () => Object(1n) as object]
	];

	it.each(LOST)(
		'%s whose prototype is set straight to Object.prototype is refused, naming the prop (#2702)',
		(_, make) => {
			const v = Object.setPrototypeOf(make(), Object.prototype) as object;
			expect(() => wire_of(v)).toThrow(CODED);
		}
	);

	it.each(LOST)(
		'%s whose prototype is set straight to Object.prototype is refused in page data with a coded error (#2702)',
		(_, make) => {
			const v = Object.setPrototypeOf(make(), Object.prototype) as object;
			expect(() => devalue_text({ data: { v } }, {})).toThrow(
				/^\[ogygia\] .* would cross into the page as a plain object[\s\S]*\/e\/value_lost_its_prototype/
			);
		}
	);

	it('a Map whose prototype is set straight to Object.prototype never takes the JSON lane (#2702)', () => {
		const v = Object.setPrototypeOf(new Map([['a', 1]]), Object.prototype) as object;
		const memo = new MeasureMemo();
		measure({ v }, memo);
		expect(json_node(memo, v)).toBe(false);
	});

	it('a store whose prototype is a null-prototype object lists that prototype’s extra method (#2702)', () => {
		const layer = Object.assign(Object.create(null) as object, { reset: (): void => {} });
		const store = Object.assign(Object.create(layer) as object, {
			subscribe: (): (() => void) => () => {}
		});
		expect(store_methods(store)).toEqual([{ name: 'reset', accessor: false }]);
	});

	it('a Proxy around a null-prototype Map crosses as an empty null-prototype object: a known limit, as the Proxy hides the Map it wraps (#2702)', () => {
		const v = new Proxy(Object.setPrototypeOf(new Map([['a', 1]]), null) as object, {});
		expect(wire_of(v)).toBe(wire_of(Object.create(null)));
	});

	it('a function on any layer of an odd prototype chain is refused with a coded error naming the prop', () => {
		fc.assert(
			fc.property(shape, (s) => {
				const { value, holds_fn, brand_lost, untouched } = build(s);
				let error: unknown = null;
				try {
					wire_of(value);
				} catch (e) {
					error = e;
				}
				if (error !== null) expect(String((error as Error).message)).toMatch(LOUD);
				if (holds_fn || brand_lost) expect(error).not.toBeNull();
				if (untouched) expect(error).toBeNull();
			}),
			{ numRuns: 400 }
		);
	});
});

describe('with no node:util to ask, a value is not asked its kind (#2702)', () => {
	const LOAD = Object.getOwnPropertyDescriptor(process, 'getBuiltinModule');
	afterEach(() => {
		if (LOAD) Object.defineProperty(process, 'getBuiltinModule', LOAD);
	});

	async function walk_without_util() {
		vi.resetModules();
		Object.defineProperty(process, 'getBuiltinModule', { value: undefined, configurable: true });
		return (await import('../src/portable-form.ts')).map_functions;
	}

	it('with no node:util, a Map with no Map.prototype on its chain is not told: a known limit, as only a getter that throws could tell it, too slow on every object', async () => {
		const map_functions = await walk_without_util();
		const keep = (fn: unknown): unknown => fn;
		const lost = Object.setPrototypeOf(new Map([['a', 1]]), Object.prototype) as object;
		expect(map_functions(lost, keep)).toBe(lost);
		const record = Object.assign(Object.create(null) as object, { a: 1 });
		expect(map_functions(record, keep)).toBe(record);
	});

	it('with no node:util, a typed array with no typed array prototype on its chain is still refused', async () => {
		const map_functions = await walk_without_util();
		const keep = (fn: unknown): unknown => fn;
		expect(() =>
			map_functions(Object.setPrototypeOf(new Uint8Array([1]), Object.prototype), keep)
		).toThrow(/a Uint8Array with no Uint8Array\.prototype/);
	});
});

describe('the wire never writes an object as plain when its prototype is the app’s (#2702)', () => {
	it('an object whose prototype is a null-prototype object of the app is refused, never crossing without it', () => {
		const v = Object.create(
			Object.assign(Object.create(null) as object, { kind: 'card' })
		) as object;
		expect(() => wire_of(v)).toThrow(LOUD);
	});
});
