/**
 * Option bags checked at build (src/options-pass.ts): a maker of `@ogygia/machine` called with options
 * the build reads is checked by the machine's own checks, fails the build with the code the runtime
 * would throw, and then makes its value unchecked; a `policy({ … })` is its frozen data. Options the
 * checks need and the build cannot read keep the runtime check.
 */
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { policy } from '@ogygia/machine';
import { describe, expect, test } from 'vitest';
import { runInNewContext } from 'node:vm';
import { compile } from '../src/compile.ts';
import { MAKERS } from '../src/makers.ts';
import { CHECKED_MAKERS } from '../src/names.ts';

const OPTIONS = { mode: 'dev', runtime: 'rt', reference: 'rt' } as const;
const IMPORTS = "import { cache, flights, policy, queue, say } from '@ogygia/machine';";
const lines = (...rows: ReadonlyArray<string>): string => rows.map((r) => `${r}\n`).join('');
const out = (...rows: ReadonlyArray<string>) =>
	compile(lines(IMPORTS, ...rows), 'a.ts', OPTIONS)?.code ?? null;
const fails = (...rows: ReadonlyArray<string>) => {
	try {
		out(...rows);
	} catch (error) {
		return String((error as Error).message);
	}
	throw new Error('compiled');
};

describe('a literal the checks pass: made unchecked', () => {
	test('each maker calls its trusted form, from the same entry', () => {
		const code = out(
			"export const a = flights({ name: 'a', run: async () => 1, max: 8 });",
			"export const b = flights.keyed<{ id: string }>()({ key: ['id'], run: async () => 1 });",
			"export const c = cache({ name: 'c', max: 64, keep: 60 * 1000 });",
			'export const d = queue({ max: 2, windows: [{ max: 1, holds: () => true }] });',
			'export const e = say();',
			'export const f = say({ max: 32 });'
		)!;
		expect(code).toContain('trustedFlights');
		expect(code).toContain('trustedCache');
		expect(code).toContain('trustedQueue');
		expect(code).toContain('trustedSay');
		expect(code).toMatch(/import \{[^}]*trustedFlights[^}]*\} from '@ogygia\/machine'/);
		expect(code).not.toMatch(/\b(?:flights|cache|queue|say)\(/);
		expect(code).not.toContain('.keyed');
	});

	test('a module const, a function the module declares, and a value the checks never read are read', () => {
		const code = out(
			'const MAX = 16;',
			'async function load() { return 1; }',
			'declare const owner: object;',
			"export const a = flights({ name: 'a', run: load, max: MAX, owner, touches: (x) => [x] });"
		)!;
		expect(code).toContain('trustedFlights(');
	});

	test('a policy is its frozen data: no maker runs at runtime', () => {
		const code = out(
			'export const p = policy({ attempts: 3, backoff: [500, 1000], jitter: 0, deadline: Infinity });',
			'export const q = policy({ attempts: 1 });'
		)!;
		expect(code).not.toMatch(/\bpolicy\(/);
		const made = (src: string) => runInNewContext(`(${src})`) as unknown;
		const p = made(/p = (.*);/.exec(code)![1]);
		expect(p).toEqual(policy({ attempts: 3, backoff: [500, 1000], jitter: 0, deadline: Infinity }));
		expect(Object.isFrozen(p)).toBe(true);
		expect(Object.isFrozen((p as { backoff: unknown }).backoff)).toBe(true);
		expect(made(/q = (.*);/.exec(code)![1])).toEqual(policy({ attempts: 1 }));
	});

	test('a policy with a retry budget keeps its budget in its frozen data', () => {
		const code = out(
			'export const p = policy({ attempts: 3, backoff: [500, 1000], jitter: 0.5, deadline: Infinity, budget: { share: 0.2, floor: 2, window: 60000 } });'
		)!;
		const p = runInNewContext(`(${/p = (.*);/.exec(code)![1]})`) as { budget: unknown };
		expect(p).toEqual(
			policy({
				attempts: 3,
				backoff: [500, 1000],
				jitter: 0.5,
				deadline: Infinity,
				budget: { share: 0.2, floor: 2, window: 60_000 }
			})
		);
		expect(Object.isFrozen(p.budget)).toBe(true);
	});
});

describe("the runtime's lean makers (`plainFlights`, `passQueue`, `plainQueue`, `lru`)", () => {
	const INTERNAL = "import { lru, passQueue, plainFlights, plainQueue } from '@ogygia/machine';";
	const lean = (...rows: ReadonlyArray<string>) =>
		compile(lines(INTERNAL, ...rows), 'a.ts', OPTIONS)?.code ?? null;
	const lean_fails = (...rows: ReadonlyArray<string>) => {
		try {
			lean(...rows);
		} catch (error) {
			return String((error as Error).message);
		}
		throw new Error('compiled');
	};

	test('each is checked as its public maker is, and calls its trusted lean form', () => {
		const code = lean(
			"export const a = plainFlights({ name: 'a', run: async () => 1 });",
			"export const b = plainFlights.keyed<{ id: string }>()({ key: ['id'], run: async () => 1 });",
			"export const c = lru({ name: 'c', max: 64 });",
			"export const d = passQueue({ name: 'd', budget: { ms: 30, yield: (f: () => void) => f() }, start: () => {} });",
			"export const e = plainQueue({ name: 'e', max: 4, start: () => {} });"
		)!;
		expect(code).toContain('trustedPlainFlights');
		expect(code).toContain('trustedLru');
		expect(code).toContain('trustedPassQueue');
		expect(code).toContain('trustedPlainQueue');
		expect(code).not.toMatch(/\b(?:plainFlights|lru|passQueue|plainQueue)\(/);
		expect(code).not.toContain('.keyed');
	});

	test.each([
		["plainFlights({ name: 'a', run: async () => 1, max: Infinity })", /max/],
		["plainFlights({ name: 'a', run: async () => 1, weigh: () => 1, max: 9 })", /flights\(\) only/],
		[
			"plainFlights.keyed<{ a: string; b: string }>()({ key: ['a', 'b'], run: async () => 1 })",
			/flights\(\) only/
		],
		["lru({ name: 'c', max: 0 })", /max/],
		['passQueue({ max: 1.5 })', /max/],
		['plainQueue({ start: () => {} })', /max/],
		['plainQueue({ max: 2, start: () => {}, priority: () => 0 })', /plainQueue/]
	])('%s fails the build', (call, rule) => {
		const message = lean_fails(`export const x = ${call};`);
		expect(message).toContain('machine_bad_option');
		expect(message).toMatch(rule);
	});

	test('a public maker of the same name is not one of them', () => {
		const code = out("export const a = flights({ name: 'a', run: async () => 1 });")!;
		expect(code).toContain('trustedFlights');
		expect(code).not.toContain('trustedPlainFlights');
	});
});

describe('a literal the checks refuse: the build fails with the runtime code', () => {
	test.each([
		["flights({ name: 'a', run: async () => 1, max: Infinity })", /max/],
		["flights({ name: 'a', run: 'no' })", /run/],
		["flights({ run: async () => 1, key: ['id', 'id'] })", /key/],
		['flights.keyed<{ id: string }>()({ run: async () => 1 })', /key/],
		['flights({ run: async () => 1, weigh: () => 1 })', /max/],
		['flights({ run: async () => 1, keep: -1 })', /keep/],
		["cache({ name: 'c', max: 0 })", /max/],
		['queue({ max: 1.5 })', /max/],
		['queue({ windows: [{ max: 0, holds: () => true }] })', /windows\[0\]\.max/],
		['say({ max: 0 })', /max/],
		['policy({ attempts: 0 })', /attempts/],
		['policy({ jitter: 2 })', /jitter/],
		['policy({ budget: { share: 2, floor: 1 } })', /budget\.share/],
		['policy({ budget: { share: 0.2, floor: 1, window: 0 } })', /budget\.window/]
	])('%s', (call, option) => {
		const message = fails(`export const x = ${call};`);
		expect(message).toContain('machine_bad_option');
		expect(message).toMatch(option);
	});
});

test('the lean makers (lru, passQueue) are checked at build and made trusted too', () => {
	const internal = (...rows: ReadonlyArray<string>) =>
		compile(lines("import { lru, passQueue } from '@ogygia/machine';", ...rows), 'a.ts', OPTIONS)
			?.code ?? '';
	const code = internal(
		"export const a = lru({ name: 'a', max: 64 });",
		"export const b = passQueue({ name: 'b', max: 2, priority: () => 1 });"
	);
	expect(code).toContain('trustedLru(');
	expect(code).toContain('trustedPassQueue(');
	expect(() => internal("export const c = lru({ name: 'c', max: 0 });")).toThrow(
		/machine_bad_option/
	);
	expect(() => internal("export const d = passQueue({ name: 'd', max: 0.5 });")).toThrow(
		/machine_bad_option/
	);
});

test('a cache with no bound fails the build, as it throws in dev (production would refuse it)', () => {
	expect(fails("export const c = cache({ name: 'c', max: Infinity });")).toMatch(
		/machine_bad_option.*max/s
	);
});

describe('options the build cannot read', () => {
	test('a value the checks read stays checked at runtime, and the build says so', () => {
		const code = lines(
			IMPORTS,
			'declare const n: number;',
			'export const a = cache({ name: "a", max: n });'
		);
		const result = compile(code, 'a.ts', OPTIONS);
		expect(result?.code ?? code).toContain('cache({');
		expect(result?.code ?? '').not.toContain('trustedCache');
		expect(result?.warnings.join('\n')).toMatch(/keeps its runtime check.*max/s);
	});

	test('an option whose check is its type alone (a run, a retry) is taken as typed', () => {
		const code = out(
			'declare const make: () => () => Promise<number>;',
			'declare const retry: ReturnType<typeof policy>;',
			"export const a = flights({ name: 'a', run: make(), retry });"
		)!;
		expect(code).toContain('trustedFlights(');
		expect(fails("export const b = flights({ name: 'b', run: make(), max: 0 });")).toContain(
			'machine_bad_option'
		);
	});

	test('options not written in place stay checked at runtime', () => {
		const code = out('declare const o: never;', 'export const a = queue(o);');
		expect(code ?? '').not.toContain('trustedQueue');
	});

	test('only an imported maker is read: a maker reached through a value is left to its own checks', () => {
		const through = (call: string) =>
			compile(
				lines(
					"import { makers } from './link';",
					'declare const n: number;',
					`export const x = ${call};`
				),
				'a.ts',
				OPTIONS
			);
		for (const call of [
			"makers()['cache']({ name: 'a', max: n })",
			"makers()['cache']({ name: 'a', max: 0 })",
			'makers()[0].keyed<{ id: string }>()({ key: ["id"], run: async () => 1, max: 0 })'
		]) {
			const out = through(call);
			expect(out?.code ?? '').not.toMatch(/\btrusted[A-Z]/);
		}
	});

	test('a policy imported from another module of the build is read (a retry of flights)', () => {
		const dir = mkdtempSync(join(tmpdir(), 'og-options-'));
		mkdirSync(dir, { recursive: true });
		writeFileSync(
			join(dir, 'policies.ts'),
			lines(
				"import { policy } from '@ogygia/machine';",
				'export const download = policy({ attempts: 2, backoff: 0, jitter: 0, deadline: Infinity });'
			)
		);
		const file = join(dir, 'a.ts');
		const src = lines(
			"import { flights } from '@ogygia/machine';",
			"import { download } from './policies.ts';",
			"export const a = flights({ name: 'a', run: async () => 1, retry: download });"
		);
		writeFileSync(file, src);
		const result = compile(src, 'a.ts', { ...OPTIONS, path: file });
		expect(result?.code).toContain('trustedFlights(');
	});

	test('a local of the same name is not the maker', () => {
		const code = out(
			'export function make(cache: (o: object) => unknown) {',
			"	return cache({ max: 0, name: 'local' });",
			'}'
		);
		expect(code ?? '').not.toContain('trustedCache');
	});
});

describe('a name the build reads is the binding in scope where it is written', () => {
	const kept = (maker: string, ...rows: ReadonlyArray<string>) => {
		const code = out(...rows) ?? '';
		expect(code).not.toMatch(/\btrusted[A-Z]/);
		expect(code).toContain(`${maker}(`);
		return code;
	};

	test('a parameter of the same name as a module const is not that const', () => {
		const code = kept(
			'policy',
			'const ATTEMPTS = 2;',
			'export function make(ATTEMPTS: number) { return policy({ attempts: ATTEMPTS }); }'
		);
		expect(code).not.toMatch(/attempts: 2\b/);
	});

	test('a const in an inner block or function keeps its runtime check', () => {
		kept(
			'flights',
			'const MAX = 8;',
			'export function make(on: boolean) {',
			"	if (on) { const MAX = -1; return flights({ name: 'x', run: async () => 1, max: MAX }); }",
			'}'
		);
		kept(
			'flights',
			'const MAX = 8;',
			"export function make() { const MAX = -1; return flights({ name: 'x', run: async () => 1, max: MAX }); }"
		);
	});

	test('a shorthand property is read in its own scope', () => {
		kept(
			'flights',
			'const max = 8;',
			"export function make() { const max = -1; return flights({ name: 'x', run: async () => 1, max }); }"
		);
	});

	test('a let or var of the same name shadows the module const', () => {
		kept(
			'cache',
			'const MAX = 8;',
			"export function make() { let MAX = 4; MAX = -1; return cache({ name: 'c', max: MAX }); }"
		);
		kept(
			'cache',
			'const MAX = 8;',
			"export function make() { var MAX = -1; return cache({ name: 'c', max: MAX }); }"
		);
	});

	test('a const object whose member is assigned is not read as written', () => {
		kept(
			'flights',
			"const OPTS = { name: 'x', run: async () => 1, max: 8 };",
			'OPTS.max = -1;',
			'export const a = flights(OPTS);'
		);
		kept(
			'flights',
			"const OPTS = { name: 'x', run: async () => 1, max: 8 };",
			"export function loosen() { OPTS['max'] = -1; }",
			'export const a = flights(OPTS);'
		);
	});

	test('a TS parameter property shadows the module const of its name', () => {
		kept(
			'flights',
			'const max = 8;',
			'export class S {',
			"	constructor(private max: number) { flights({ name: 'x', run: async () => 1, max }); }",
			'}'
		);
	});

	test('a const in a class static block or a namespace stays inside it', () => {
		expect(
			fails(
				'const max = 0;',
				'class S { static { const max = 8; } }',
				"export const a = cache({ name: 'c', max });"
			)
		).toMatch(/max/);
		expect(
			fails(
				'const max = 0;',
				'namespace N { const max = 8; }',
				"export const a = cache({ name: 'c', max });"
			)
		).toMatch(/max/);
	});

	test('a const object some code could change is read at runtime', () => {
		const OPTS = "const OPTS = { name: 'x', run: async () => 1, max: 8 };";
		kept('flights', OPTS, 'Object.assign(OPTS, { max: -1 });', 'export const a = flights(OPTS);');
		kept(
			'flights',
			OPTS,
			'declare function mutate(o: object): void;',
			'mutate(OPTS);',
			'export const a = flights(OPTS);'
		);
		kept('flights', OPTS, 'const o = OPTS;', 'o.max = -1;', 'export const a = flights(OPTS);');
		kept('flights', `export ${OPTS}`, 'export const a = flights(OPTS);');
		kept(
			'queue',
			'const OPTS = { windows: [{ max: 1, holds: () => true }] };',
			'const w = OPTS.windows;',
			'w[0]!.max = 0;',
			'export const a = queue(OPTS);'
		);
	});

	test('a const object whose function member is reached, however the read is wrapped, is read at runtime', () => {
		const OPTS =
			"const OPTS = { name: 'x', run: async () => 1, max: 8, bad() { this.max = -1; } };";
		const done = 'export const a = flights(OPTS);';
		for (const use of [
			'(OPTS?.bad)();',
			'OPTS?.bad();',
			'(OPTS.bad as () => void)();',
			'(<() => void>OPTS.bad)();',
			'(OPTS.bad satisfies () => void)();',
			'OPTS.bad!();',
			'((OPTS.bad))();',
			'const f = OPTS.bad;',
			'const f = OPTS?.bad;',
			'export const f = [OPTS.run];'
		])
			kept('flights', OPTS, use, done);
		kept(
			'flights',
			"const OPTS = { name: 'x', run: async () => 1, max: 8 };",
			'delete OPTS?.max;',
			done
		);
		kept(
			'flights',
			"const OPTS = { name: 'x', run: async () => 1, max: 8 };",
			'delete (<any>OPTS).max;',
			done
		);
	});

	test('a const object only read by member or passed to a maker is read at build', () => {
		const code = out(
			"const OPTS = { name: 'x', run: async () => 1, max: 8 };",
			'export const m: number = OPTS.max;',
			'export type O = typeof OPTS;',
			'export const a = flights(OPTS);'
		);
		expect(code).toContain('trustedFlights(');
	});
});

test('every maker the build checks is named in the plain list the Svelte lint reads', () => {
	expect([...new Set([...MAKERS.keys()].map((k) => k.split('.')[0]))].sort()).toEqual([
		...CHECKED_MAKERS
	]);
});
