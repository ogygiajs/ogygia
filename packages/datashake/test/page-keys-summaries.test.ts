// summarize_export's EXACT answers: which export it finds, under which local name, and where a
// re-export says to follow. 'all' is always sound, so the soundness suite cannot tell a helper the
// analysis gave up on from one it read; every row here pins the precise answer (a needless 'all'
// ships the whole page seed). Rows the mutation pass found unpinned.
import { describe, expect, it } from 'vitest';
import { dedent } from '@ogygia/core/contract';
import {
	follow_pending_page_calls,
	page_data_keys,
	page_data_keys_answer,
	summarize_export,
	type AllReason,
	type ExportSummary,
	type PageKeys,
	type PendingCall
} from '../src/analysis.ts';

const b = new Set(['b']);
const none = new Set<string>();

const ROWS: [string, string, number, ExportSummary][] = [
	// the export is a function of this module, under its own name or another
	['export function h(p) { return p.data.b; }', 'h', 0, b],
	['export const h = (p) => p.data.b;', 'h', 0, b],
	['export const h = function (p) { return p.data.b; };', 'h', 0, b],
	['export const a = (p) => p.data.a, h = (p) => p.data.b;', 'h', 0, b],
	['function g(p) { return p.data.b; }\nexport { g as h };', 'h', 0, b],
	['const g = (p) => p.data.b;\nexport { g as h };', 'h', 0, b],
	['const g = function (p) { return p.data.b; };\nexport { g as h };', 'h', 0, b],
	['export function h(a, p) { return p.data.b + a.data.a; }', 'h', 1, new Set(['b'])],
	['export function h(a, p) { return p.url; }', 'h', 1, none],
	// a nested function of the same name is not the export
	[
		dedent`
			function outer() { function g(p) { return p.url; } return g; }
			function g(p) { return p.data.b; }
			export { g as h };
		`,
		'h',
		0,
		b
	],
	[
		dedent`
			function outer() { const g = (p) => p.url; return g; }
			const g = (p) => p.data.b;
			export { g as h };
		`,
		'h',
		0,
		b
	],
	// not a function this module declares: follow, or give up
	["export { g as h } from './x';", 'h', 0, { follow: ['./x'], imported: 'g' }],
	["export { h } from './x';", 'h', 0, { follow: ['./x'], imported: 'h' }],
	["import { g } from './x';\nexport { g as h };", 'h', 0, { follow: ['./x'], imported: 'g' }],
	["import { k as g } from './x';\nexport { g as h };", 'h', 0, { follow: ['./x'], imported: 'k' }],
	["export * from './a';\nexport { h } from './b';", 'h', 0, { follow: ['./b'], imported: 'h' }],
	["export { h } from './b';\nexport * from './a';", 'h', 0, { follow: ['./b'], imported: 'h' }],
	["export * from './a';\nexport function h(p) { return p.data.b; }", 'h', 0, b],
	['export const h = 1;', 'h', 0, 'all'],
	['export const h = (p) => p.data.b;', 'k', 0, 'all'],
	['export class h { constructor(p) { this.b = p.data.b; } }', 'h', 0, 'all'],
	['export function h(p) { return p.data.b;', 'h', 0, 'all'],
	// an import is not an `export *`, and another exported function is not the one asked for
	["import { g } from './x';\nexport const k = 1;", 'h', 0, 'all'],
	['export function h(p) { return p.data.b; }\nexport function k(p) { return p.url; }', 'h', 0, b]
];

describe('summarize_export answers exactly', () => {
	it.each(ROWS)('%s (%s, arg %i)', (code, name, arg, want) => {
		expect(summarize_export(code, '/app/src/lib/h.ts', 'script', name, arg)).toEqual(want);
	});

	it('reads a component module script', () => {
		const code = dedent`
			<script module>
				export function h(p) { return p.data.b; }
			</script>
			<p>hi</p>
		`;
		expect(summarize_export(code, '/app/src/lib/H.svelte', 'svelte', 'h', 0)).toEqual(b);
	});

	it.each([
		// a function expression of this module is followed like an arrow or a declaration
		['const f = function (p) { return p.data.b; };\nuse(f(page));', ['b']],
		// `arguments` outside a function handed the page reaches nothing of it
		['function f() { return arguments.length; }\nuse(f(), page.data.b);', ['b']],
		// a module that does not parse ships all
		['use(page.data.b);\nconst = ;', 'all']
	])('page_data_keys: %s', (body, want) => {
		const code = `import { page } from '$app/state';\n${body}`;
		const { keys } = page_data_keys_answer(code, '/app/src/lib/x.ts', 'script');
		expect(keys === 'all' ? 'all' : [...(keys ?? [])].sort()).toEqual(want);
	});

	it('a default-imported helper handed the page is followed by its default export', () => {
		const code = dedent`
			import { page } from '$app/state';
			import h from './h';
			use(h(page));
		`;
		const { keys, pending } = page_data_keys_answer(code, '/app/src/lib/x.ts', 'script');
		expect(keys).toEqual(new Set());
		expect(pending).toEqual([{ specifier: './h', imported: 'default', arg: 0, line: 3 }]);
	});

	it("names the line of the read that ships all, not the module's last", () => {
		const code = dedent`
			import { page } from '$app/state';
			const d = page.data;
			export const a = d.a;
			export const b = 1;
		`;
		expect(page_data_keys_answer(code, '/app/src/lib/x.ts', 'script').reason?.line).toBe(2);
	});

	it('a component that does not parse gives up', () => {
		expect(summarize_export('<script>{</script>', '/app/src/lib/H.svelte', 'svelte', 'h', 0)).toBe(
			'all'
		);
	});
});

/** Reads the browser can take must count: only a test that is true on the server alone
 *  (`typeof window === 'undefined'`, `import.meta.env.SSR`) or its negation picks a side. */
describe('a read in a branch the browser can take counts', () => {
	it.each([
		'if (!flag) use(page.data.b);',
		'if (!!flag) use(page.data.b);',
		'if (flag) use(page.data.b);',
		'flag && use(page.data.b);',
		"if (typeof window === 'undefined') {} else use(page.data.b);",
		"if (typeof window !== 'undefined') use(page.data.b);",
		"if (typeof window != 'undefined') use(page.data.b);",
		"if ('undefined' !== typeof document) use(page.data.b);",
		"if (!(typeof window === 'undefined')) use(page.data.b);",
		"if (typeof window === 'object') use(page.data.b);",
		"if (typeof foo === 'undefined') use(page.data.b);",
		"if (typeof window === 'string') use(page.data.b);",
		"if (typeof window < 'undefined') use(page.data.b);",
		"if (void window === 'undefined') use(page.data.b);",
		"use(typeof window === 'undefined' ? 0 : page.data.b);",
		'if (import.meta.env.DEV) use(page.data.b);',
		'if (env.SSR) use(page.data.b);',
		'if (import.meta.env[SSR]) use(page.data.b);',
		'if (!import.meta.env.SSR) use(page.data.b);',
		'if (import.meta.env.SSR) {} else use(page.data.b);'
	])('%s', (body) => {
		const code = `import { page } from '$app/state';\n${body}`;
		const keys = page_data_keys(code, '/app/src/lib/x.ts', 'script');
		expect(
			keys === 'all' || keys?.has('b'),
			JSON.stringify(keys === 'all' ? keys : keys && [...keys])
		).toBe(true);
	});

	it.each([
		"if (typeof window === 'undefined') use(page.data.b);",
		"if (typeof document == 'undefined') use(page.data.b);",
		"if ('undefined' === typeof window) use(page.data.b);",
		"if (!(typeof window !== 'undefined')) use(page.data.b);",
		'if (import.meta.env.SSR) use(page.data.b);',
		"typeof window === 'undefined' && use(page.data.b);",
		"use(typeof window === 'undefined' ? page.data.b : 0);"
	])('%s is server only', (body) => {
		const code = dedent`
			import { page } from '$app/state';
			use(page.data.a);
			${body}
		`;
		expect(page_data_keys(code, '/app/src/lib/x.ts', 'script')).toEqual(new Set(['a']));
	});
});

/** A local function rebound by any assignment form may run another body: never followed. */
describe('a followed function rebound by destructuring is not followed', () => {
	it.each([
		'({ f } = { f: (p) => p.data.b });',
		'({ x: f } = { x: (p) => p.data.b });',
		'({ f = (p) => p.data.b } = {});',
		'[f] = [(p) => p.data.b];',
		'[f = (p) => p.data.b] = [];',
		'[...[f]] = [(p) => p.data.b];',
		'({ ...f } = {});',
		'((f) = (p) => p.data.b);',
		'(f as any) = (p) => p.data.b;'
	])('%s', (rebind) => {
		const code = dedent`
			import { page } from '$app/state';
			let f = (p) => p.url;
			${rebind}
			use(f(page));
		`;
		const keys = page_data_keys(code, '/app/src/lib/x.ts', 'script');
		expect(
			keys === 'all' || keys?.has('b'),
			JSON.stringify(keys === 'all' ? keys : keys && [...keys])
		).toBe(true);
	});
});

describe('a renamed re-export is followed under its source name', () => {
	it('`export { g as h }` looks for g, not h, in the source module', async () => {
		const files: Record<string, string> = {
			'/r/barrel.ts': "export { g as h } from './impl';",
			'/r/impl.ts': dedent`
				export function g(p) { return p.data.b; }
				export function h(p) { return p.url; }
			`
		};
		const program = {
			page_keys: new Map<string, PageKeys>([['/app/A.ts', new Set()]]),
			page_key_reasons: new Map<string, AllReason>(),
			page_pending: new Map<string, PendingCall[]>([
				['/app/A.ts', [{ specifier: '/r/barrel', imported: 'h', arg: 0, line: 2 }]]
			]),
			page_route: new Set<string>()
		};
		await follow_pending_page_calls(
			program,
			async (spec, importer) => ({
				id: spec.startsWith('./')
					? `${importer.replace(/[^/]+$/, '')}${spec.slice(2)}.ts`
					: `${spec}.ts`
			}),
			(f) => files[f] ?? null
		);
		expect(program.page_keys.get('/app/A.ts')).toEqual(new Set(['b']));
	});
});

describe('a helper behind a chain of re-exports', () => {
	const chain = async (n: number) => {
		const files: Record<string, string> = {};
		for (let i = 0; i < n; i++) files[`/r/b${i}.ts`] = `export { h } from './b${i + 1}';`;
		files[`/r/b${n}.ts`] = 'export function h(p) { return p.data.b; }';
		const program = {
			page_keys: new Map<string, PageKeys>([['/app/A.ts', new Set()]]),
			page_key_reasons: new Map<string, AllReason>(),
			page_pending: new Map<string, PendingCall[]>([
				['/app/A.ts', [{ specifier: '/r/b0', imported: 'h', arg: 0, line: 2 }]]
			]),
			page_route: new Set<string>()
		};
		await follow_pending_page_calls(
			program,
			async (spec, importer) => ({
				id: spec.startsWith('./')
					? `${importer.replace(/[^/]+$/, '')}${spec.slice(2)}.ts`
					: `${spec}.ts`
			}),
			(f) => files[f] ?? null
		);
		return program;
	};

	it('is followed through four re-exports, as the limit says (#2313)', async () => {
		expect((await chain(4)).page_keys.get('/app/A.ts')).toEqual(new Set(['b']));
	});

	it('past four re-exports reads all of page.data, and says it sits behind more than four (#2313)', async () => {
		const program = await chain(5);
		expect(program.page_keys.get('/app/A.ts')).toBe('all');
		expect(program.page_key_reasons.get('/app/A.ts')?.why).toContain('more than 4 re-exports');
	});
});

describe('a helper behind `export *` fan-outs', () => {
	const follow = async (files: Record<string, string>) => {
		let resolves = 0;
		const program = {
			page_keys: new Map<string, PageKeys>([['/app/A.ts', new Set()]]),
			page_key_reasons: new Map<string, AllReason>(),
			page_pending: new Map<string, PendingCall[]>([
				['/app/A.ts', [{ specifier: '/r/s0', imported: 'h', arg: 0, line: 2 }]]
			]),
			page_route: new Set<string>()
		};
		await follow_pending_page_calls(
			program,
			async (spec, importer) => {
				if (++resolves > 1000) throw new Error('the follow does not stop');
				return {
					id: spec.startsWith('./')
						? `${importer.replace(/[^/]+$/, '')}${spec.slice(2)}.ts`
						: `${spec}.ts`
				};
			},
			(f) => files[f] ?? null
		);
		return { program, resolves };
	};

	it('counts every hop across its branches: five re-exports, two of them fan-outs, read all of page.data (#2495)', async () => {
		const { program } = await follow({
			'/r/s0.ts': "export * from './x';\nexport * from './s1';",
			'/r/s1.ts': "export * from './x';\nexport * from './s2';",
			'/r/s2.ts': "export { h } from './s3';",
			'/r/s3.ts': "export { h } from './s4';",
			'/r/s4.ts': "export { h } from './s5';",
			'/r/s5.ts': 'export function h(p) { return p.data.b; }',
			'/r/x.ts': 'export const k = 1;'
		});
		expect(program.page_keys.get('/app/A.ts')).toBe('all');
		expect(program.page_key_reasons.get('/app/A.ts')?.why).toContain('more than 4 re-exports');
	});

	it('two modules that `export *` from each other and hold no helper say it was not found (#2495)', async () => {
		const { program, resolves } = await follow({
			'/r/s0.ts': "export * from './s1';\nexport * from './x';",
			'/r/s1.ts': "export * from './s0';\nexport * from './x';",
			'/r/x.ts': 'export const k = 1;'
		});
		expect(program.page_keys.get('/app/A.ts')).toBe('all');
		expect(program.page_key_reasons.get('/app/A.ts')?.why).toContain('was not found');
		expect(resolves).toBeLessThan(100);
	});

	it('a branch that finds the helper handing the page on says so, even when a later branch runs past the limit', async () => {
		const { program } = await follow({
			'/r/s0.ts': "export * from './real';\nexport * from './s1';",
			'/r/s1.ts': "export * from './s0';",
			'/r/real.ts': 'export function h(p) { return g(p); }'
		});
		expect(program.page_keys.get('/app/A.ts')).toBe('all');
		expect(program.page_key_reasons.get('/app/A.ts')?.why).toContain('hands the page on');
	});

	it.each([
		["'./gone', then './real'", "export * from './gone';\nexport * from './real';"],
		["'./real', then './gone'", "export * from './real';\nexport * from './gone';"]
	])(
		'a branch that cannot be read leaves the others to answer, in either order: %s',
		async (_, s0) => {
			const { program } = await follow({
				'/r/s0.ts': s0,
				'/r/real.ts': 'export function h(p) { return p.data.b; }'
			});
			expect(program.page_keys.get('/app/A.ts')).toEqual(new Set(['b']));
		}
	);

	it.each([
		['declared', "export const h = make();\nexport * from './b';"],
		[
			'declared, then exported by name',
			dedent`
				const h = make();
				export { h };
				export * from './b';
			`
		]
	])(
		'a name the module exports itself hides the same name behind its `export *`: %s',
		async (_, s0) => {
			const { program } = await follow({
				'/r/s0.ts': s0,
				'/r/b.ts': 'export function h(p) { return p.data.b; }'
			});
			expect(program.page_keys.get('/app/A.ts')).toBe('all');
		}
	);

	it('an `export * as` namespace is not searched like a plain `export *`', async () => {
		const { program } = await follow({
			'/r/s0.ts': "export * as u from './b';\nexport * from './c';",
			'/r/b.ts': 'export function h(p) { return p.data.b; }',
			'/r/c.ts': 'export const h = make();'
		});
		expect(program.page_keys.get('/app/A.ts')).toBe('all');
	});

	it('a name two `export *` branches both export is ambiguous, so it reads all of page.data', async () => {
		const { program } = await follow({
			'/r/s0.ts': "export * from './b';\nexport * from './c';",
			'/r/b.ts': 'export function h(p) { return p.data.b; }',
			'/r/c.ts': 'export function h(p) { return p.data.c; }'
		});
		expect(program.page_keys.get('/app/A.ts')).toBe('all');
		expect(program.page_key_reasons.get('/app/A.ts')?.why).toContain('more than one');
	});

	it('a component re-exported as `default` is a component, not a helper the module lacks', async () => {
		const program = {
			page_keys: new Map<string, PageKeys>([['/app/A.ts', new Set()]]),
			page_key_reasons: new Map<string, AllReason>(),
			page_pending: new Map<string, PendingCall[]>([
				['/app/A.ts', [{ specifier: '/r/s0', imported: 'Card', arg: 0, line: 2 }]]
			]),
			page_route: new Set<string>()
		};
		const files: Record<string, string> = {
			'/r/s0.ts': "export { default as Card } from './Card.svelte';",
			'/r/Card.svelte': '<script>let { p } = $props();</script>{p.data.b}'
		};
		await follow_pending_page_calls(
			program,
			async (spec) => ({ id: spec.startsWith('./') ? `/r/${spec.slice(2)}` : `${spec}.ts` }),
			(f) => files[f] ?? null
		);
		expect(program.page_keys.get('/app/A.ts')).toBe('all');
		expect(program.page_key_reasons.get('/app/A.ts')?.why).not.toContain('is not exported');
	});

	it.each([
		['a star', "export * from './c';"],
		['a named re-export', "export { h } from './c';"]
	])(
		'one binding reached through two `export *` paths is one answer, not ambiguous: %s',
		async (_, a) => {
			const { program } = await follow({
				'/r/s0.ts': "export * from './a';\nexport * from './c';",
				'/r/a.ts': a,
				'/r/c.ts': 'export function h(p) { return p.data.b; }'
			});
			expect(program.page_keys.get('/app/A.ts')).toEqual(new Set(['b']));
		}
	);

	it.each([
		[
			'a namespace holding the name, beside a star',
			dedent`
				export * from './b';
				namespace N { export const h = (p) => p.data.c; }
				export const k = N;
			`
		],
		[
			'a namespace holding the name, beside a named re-export',
			dedent`
				namespace N { export function h(p) { return p.data.c; } }
				export { h } from './b';
			`
		]
	])("an export inside a namespace is not the module's export: %s", async (_, s0) => {
		const { program } = await follow({
			'/r/s0.ts': s0,
			'/r/b.ts': 'export function h(p) { return p.data.b; }'
		});
		expect(program.page_keys.get('/app/A.ts')).toEqual(new Set(['b']));
	});

	it("`export *` never hands on a module's default export", async () => {
		const program = {
			page_keys: new Map<string, PageKeys>([['/app/A.ts', new Set()]]),
			page_key_reasons: new Map<string, AllReason>(),
			page_pending: new Map<string, PendingCall[]>([
				['/app/A.ts', [{ specifier: '/r/s0', imported: 'default', arg: 0, line: 2 }]]
			]),
			page_route: new Set<string>()
		};
		const files: Record<string, string> = {
			'/r/s0.ts': "export * from './b';",
			'/r/b.ts': 'export default function (p) { return p.data.b; }'
		};
		await follow_pending_page_calls(
			program,
			async (spec) => ({ id: spec.startsWith('./') ? `/r/${spec.slice(2)}.ts` : `${spec}.ts` }),
			(f) => files[f] ?? null
		);
		expect(program.page_keys.get('/app/A.ts')).toBe('all');
		expect(program.page_key_reasons.get('/app/A.ts')?.why).toContain('is not exported');
	});

	it('a deep `export *` chain that never holds the name leaves the found answer alone', async () => {
		const { program } = await follow({
			'/r/s0.ts': "export * from './format';\nexport * from './ui';",
			'/r/format.ts': 'export function h(p) { return p.data.b; }',
			'/r/ui.ts': "export * from './u1';",
			'/r/u1.ts': "export * from './u2';",
			'/r/u2.ts': "export * from './u3';",
			'/r/u3.ts': "export * from './u4';",
			'/r/u4.ts': 'export const k = 1;'
		});
		expect(program.page_keys.get('/app/A.ts')).toEqual(new Set(['b']));
	});

	it('one binding reached by a long path and a short one is one answer', async () => {
		const { program } = await follow({
			'/r/s0.ts': "export * from './c';\nexport * from './t1';",
			'/r/t1.ts': "export * from './t2';",
			'/r/t2.ts': "export * from './t3';",
			'/r/t3.ts': "export * from './t4';",
			'/r/t4.ts': "export * from './c';",
			'/r/c.ts': 'export function h(p) { return p.data.b; }'
		});
		expect(program.page_keys.get('/app/A.ts')).toEqual(new Set(['b']));
	});

	it('one function exported under two names and reached by both is one answer', async () => {
		const { program } = await follow({
			'/r/s0.ts': "export * from './a';\nexport * from './c';",
			'/r/a.ts': 'export function g(p) { return p.data.b; }\nexport { g as h };',
			'/r/c.ts': "export { g as h } from './a';"
		});
		expect(program.page_keys.get('/app/A.ts')).toEqual(new Set(['b']));
	});

	it.each([
		['a type alias', 'export type h = number;'],
		['an interface', 'export interface h { x: 1 }'],
		['a declared function', 'export declare function h(p: unknown): void;'],
		['a declared const', 'export declare const h: number;'],
		['a type-only re-export', "export type { h } from './t';"]
	])(
		'%s of the same name vanishes at runtime, so it does not hide the value `export *` hands on',
		async (_, own) => {
			const { program } = await follow({
				'/r/s0.ts': `${own}\nexport * from './b';`,
				'/r/b.ts': 'export function h(p) { return p.data.b; }'
			});
			expect(program.page_keys.get('/app/A.ts')).toEqual(new Set(['b']));
		}
	);

	it('a branch that exports only a type of that name is not a second binding', async () => {
		const { program } = await follow({
			'/r/s0.ts': "export * from './a';\nexport * from './b';",
			'/r/a.ts': 'export type h = number;',
			'/r/b.ts': 'export function h(p) { return p.data.b; }'
		});
		expect(program.page_keys.get('/app/A.ts')).toEqual(new Set(['b']));
	});

	it('a type-only specifier re-exports no value, so `export *` hands on the value', async () => {
		const { program } = await follow({
			'/r/s0.ts': "export { type h } from './a';\nexport * from './b';",
			'/r/a.ts': 'export function h(p) { return p.data.a; }',
			'/r/b.ts': 'export function h(p) { return p.data.b; }'
		});
		expect(program.page_keys.get('/app/A.ts')).toEqual(new Set(['b']));
	});

	it('two branches that reach different bindings of one module, one of them a function and the other not, are ambiguous', async () => {
		const { program } = await follow({
			'/r/s0.ts': "export * from './b';\nexport * from './a';",
			'/r/a.ts': "export { a as h } from './c';",
			'/r/b.ts': "export { b2 as h } from './c';",
			'/r/c.ts': dedent`
				function a(p) { return p.data.a; }
				const b = make();
				export { b as a, a as b2 };
			`
		});
		expect(program.page_keys.get('/app/A.ts')).toBe('all');
	});

	const STAR_B = { '/r/b.ts': 'export function h(p) { return p.data.b; }' };
	it.each([
		['a type alias', 'type h = number;\nexport { h };'],
		['an interface', 'interface h { x: 1 }\nexport { h };'],
		['a declared function', 'declare function h(p: any): void;\nexport { h };'],
		['a declared const', 'declare const h: any;\nexport { h };'],
		['a namespace that holds only types', 'export namespace h { export type T = 1; }'],
		['a type alias exported under the name', 'type T = number;\nexport { T as h };'],
		['a type import exported before it is imported', "export { h };\nimport type { h } from './a';"]
	])(
		'an export `h` that is %s has no value, so the `export *` beside it still answers (#2495)',
		async (_, code) => {
			const { program } = await follow({
				'/r/s0.ts': `${code}\nexport * from './b';`,
				'/r/a.ts': 'export function h(p) { return p.data.a; }',
				...STAR_B
			});
			expect(program.page_keys.get('/app/A.ts')).toEqual(new Set(['b']));
		}
	);

	it('a type and a value of one name exported by `export { h }` is the value (#2495)', async () => {
		const { program } = await follow({
			'/r/s0.ts': dedent`
				type h = number;
				const h = (p) => p.data.v;
				export { h };
				export * from './b';
			`,
			...STAR_B
		});
		expect(program.page_keys.get('/app/A.ts')).toEqual(new Set(['v']));
	});

	it('`export { h }` above the hoisted function it names follows that function (#2495)', async () => {
		const { program } = await follow({
			'/r/s0.ts': 'export { h };\nfunction h(p) { return p.data.b; }'
		});
		expect(program.page_keys.get('/app/A.ts')).toEqual(new Set(['b']));
	});

	it('ten modules that each `export *` all ten resolve each module at most once per hop count', async () => {
		const files: Record<string, string> = { '/r/x.ts': 'export const k = 1;' };
		for (let i = 0; i < 10; i++)
			files[`/r/s${i}.ts`] = Array.from({ length: 10 }, (_, j) => `export * from './s${j}';`).join(
				'\n'
			);
		files['/r/s0.ts'] = files['/r/s1.ts'];
		const { resolves } = await follow(files);
		expect(resolves).toBeLessThanOrEqual(10 * 10 * 5);
	});
});

describe('an export the module has, in a form the analysis does not read, is never said to be missing', () => {
	it.each([
		['a default export', 'export default function (p) { return p.data.b; }', 'default'],
		['a default export of a name', 'const g = (p) => p.data.b;\nexport default g;', 'default'],
		[
			'a destructured export',
			'const obj = { h: (p) => p.data.b };\nexport const { h } = obj;',
			'h'
		],
		[
			'an array-destructured export',
			'const list = [(p) => p.data.b];\nexport const [h] = list;',
			'h'
		],
		[
			'a renamed destructured export',
			'const obj = { g: (p) => p.data.b };\nexport const { g: h } = obj;',
			'h'
		]
	])('%s', (_, code, name) => {
		const found: { route: boolean; missing?: boolean } = { route: false };
		summarize_export(code, '/r/d.ts', 'script', name, 0, found);
		expect(found.missing ?? false).toBe(false);
	});
});

describe('a component’s exports are its module script’s, never its instance script’s (#2495)', () => {
	const follow = async (files: Record<string, string>) => {
		const program = {
			page_keys: new Map<string, PageKeys>([['/app/A.ts', new Set()]]),
			page_key_reasons: new Map<string, AllReason>(),
			page_pending: new Map<string, PendingCall[]>([
				['/app/A.ts', [{ specifier: '/r/s0', imported: 'h', arg: 0, line: 2 }]]
			]),
			page_route: new Set<string>()
		};
		await follow_pending_page_calls(
			program,
			async (spec, importer) => {
				const base = spec.startsWith('./')
					? `${importer.replace(/[^/]+$/, '')}${spec.slice(2)}`
					: spec;
				return { id: base.endsWith('.svelte') ? base : `${base}.ts` };
			},
			(f) => files[f] ?? null
		);
		return program.page_keys.get('/app/A.ts');
	};
	const H = (k: string) => `export function h(p) { return p.data.${k}; }`;
	const INSTANCE_H = '<script>export function h(p) { return p.data.inst; }</script><p>x</p>';

	it('an instance-script `export function` does not hide the module script’s `export *`', async () => {
		const keys = await follow({
			'/r/s0.ts': "export * from './C.svelte';",
			'/r/C.svelte': `<script module>export * from "./b";</script>${INSTANCE_H}`,
			'/r/b.ts': H('b')
		});
		expect(keys).toEqual(new Set(['b']));
	});

	it('an instance-script `export function` beside a chain past the hop limit is not the answer', async () => {
		const files: Record<string, string> = {
			'/r/s0.ts': "export * from './C.svelte';\nexport * from './d0';",
			'/r/C.svelte': INSTANCE_H,
			'/r/d5.ts': H('deep')
		};
		for (let i = 0; i < 5; i++) files[`/r/d${i}.ts`] = `export { h } from './d${i + 1}';`;
		expect(await follow(files)).toBe('all');
	});

	it.each([
		['an instance-script `export function`', INSTANCE_H],
		['a legacy `export let` prop', '<script>export let h = (p) => p.data.prop;</script><p>x</p>']
	])('%s leaves the `export *` beside the component to answer', async (_, component) => {
		const keys = await follow({
			'/r/s0.ts': "export * from './C.svelte';\nexport * from './b';",
			'/r/C.svelte': component,
			'/r/b.ts': H('b')
		});
		expect(keys).toEqual(new Set(['b']));
	});

	it('a module-script `export function` is followed', async () => {
		const keys = await follow({
			'/r/s0.ts': "export * from './C.svelte';",
			'/r/C.svelte': '<script module>export function h(p) { return p.data.mod; }</script><p>x</p>'
		});
		expect(keys).toEqual(new Set(['mod']));
	});
});
