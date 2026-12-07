import { describe, expect, it, vi } from 'vitest';

describe('parse_module', () => {
	it('reads TypeScript, with every span exact against the source', async () => {
		const { parse_module } = await import('../src/parse/oxc.ts');
		const code = `const a: number = 1;\nexport const b = <T,>(x: T) => x;`;
		const r = parse_module(code, '/a/b.ts');
		expect(r.ok).toBe(true);
		const decl = r.program!.body[1].declaration.declarations[0];
		expect(code.slice(decl.start, decl.end)).toBe('b = <T,>(x: T) => x');
	});

	it('is null, never a throw, on a syntax error', async () => {
		const { parse_module } = await import('../src/parse/oxc.ts');
		expect(parse_module(`const a = (;`, '/a/b.ts')).toMatchObject({ program: null, ok: false });
	});

	it('a source the parser refuses outright (a read that came back null) is a failed parse, never a throw', async () => {
		const { parse_module } = await import('../src/parse/oxc.ts');
		expect(parse_module(null as unknown as string, '/a/b.ts')).toEqual({
			program: null,
			ok: false,
			comments: []
		});
	});

	it('a source the parser refuses outright has no import record, never a throw', async () => {
		const { module_record } = await import('../src/parse/oxc.ts');
		expect(module_record(null as unknown as string, '/a/b.ts')).toBe(null);
		expect(module_record('import a from', '/a/b.ts')).toBe(null);
		expect(module_record(`import a from './a.js';`, '/a/b.ts')?.module.staticImports).toHaveLength(
			1
		);
	});

	it('a module that imports the parser without parsing never loads vite', async () => {
		vi.resetModules();
		vi.doMock('vite', () => {
			throw new Error('vite loaded');
		});
		try {
			const mod = await import('../src/parse/oxc.ts');
			expect(typeof mod.parse_module).toBe('function');
		} finally {
			vi.doUnmock('vite');
			vi.resetModules();
		}
	});
});

describe('parse_region', () => {
	it('says a script it cannot parse that holds a macro call, naming the file and the dialect, once per version of that script (#2313)', async () => {
		const { parse_region } = await import('../src/parse/oxc.ts');
		const out: string[] = [];
		const spy = vi.spyOn(console, 'warn').mockImplementation((...a: unknown[]) => {
			out.push(a.map(String).join(' '));
		});
		try {
			const code = `const nav = import.meta.og.bake(() => 1);\nconst = ;`;
			const region = { code, offset: 0, lang: 'ts' as const };
			expect(parse_region(region, '/app/src/lib/Nav.svelte').ok).toBe(false);
			expect(parse_region(region, '/app/src/lib/Nav.svelte').ok).toBe(false);
			const said = out.filter((s) => s.includes('macro_script_unparsed'));
			expect(said).toHaveLength(1);
			expect(said[0]).toContain('Nav.svelte');
			expect(said[0]).toContain('TypeScript');
			parse_region({ code: 'const = ;', offset: 0, lang: 'js' }, '/app/src/lib/Plain.svelte');
			expect(out.filter((s) => s.includes('Plain.svelte'))).toEqual([]);
		} finally {
			spy.mockRestore();
		}
	});
});
