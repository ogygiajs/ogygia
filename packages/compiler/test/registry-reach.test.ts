// The csr=false client leg's registry reach walk (driver `#reaches_registry`): does a module imported
// by a csr=false route host reach a region registry through static script imports?
//
// REGRESSION (a large field app, 2026-10-06): the walk memoized a negative answer only at the TOP of
// a walk, so every shared helper below was read, parsed and walked again from every path to it —
// effectively exponential; the production build ran 17+ minutes without finishing. Guards:
//   (1) a wide fan-out over a deep shared chain reads each module at most once per build;
//   (2) a registry behind a plain helper still resolves to the client-leg variant;
//   (3) a cycle whose far side reaches a registry resolves positive from either entry point, and a
//       cycle that reaches nothing resolves negative — no early, wrong memo either way;
//   (4) one import cycle of diamonds (2^N paths) is walked in time linear in its files and edges.
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Compiler, Program, CompileCtx, normalize_import_keys } from '../src/index.ts';
import { partial_ctx_init } from './_compile-ctx.ts';
import { dedent } from '@ogygia/core/contract';
import { fc } from '@ogygia/config/sim';

const FAN = 40;
const DEPTH = 30;
const RING = 14;
const QUERY = '?og-registry-client';

let root = '';

function write(rel: string, src: string) {
	const abs = path.join(root, rel);
	fs.mkdirSync(path.dirname(abs), { recursive: true });
	fs.writeFileSync(abs, src);
}

/** A resolver shaped like the plugin context's: relative specifiers with extension probing. */
async function resolve(source: string, importer: string) {
	if (!source.startsWith('.')) return null;
	const base = path.resolve(path.dirname(importer.split('?')[0]), source);
	for (const ext of ['', '.ts', '.svelte']) {
		if (fs.existsSync(base + ext) && fs.statSync(base + ext).isFile()) return { id: base + ext };
	}
	return null;
}

function make_compiler() {
	const program = new Program({ forms: true, router: true });
	const profiler = {
		prof: {
			transformMs: 0,
			transformN: 0,
			transformHit: 0,
			prescanMs: 0,
			macroMs: 0,
			macroN: 0,
			resolveMs: 0,
			loadMs: 0
		},
		P: false,
		outHash: new Map<string, number>()
	};
	const ctx = new CompileCtx(
		partial_ctx_init({
			root,
			base: '/',
			libDir: path.join(root, 'src/lib'),
			is_dev: false,
			is_build: true,
			id_salt: '',
			visibleMargin: '0px',
			presets: {},
			import_keys: normalize_import_keys(undefined),
			resolve_alias: [],
			pkg_root: '/nowhere/ogygia',
			app_shims: {}
		})
	);
	const reads = new Map<string, number>();
	const read_file = ctx.read_file.bind(ctx);
	ctx.read_file = (abs: string) => {
		reads.set(abs, (reads.get(abs) ?? 0) + 1);
		return read_file(abs);
	};
	const compiler = new Compiler(program, profiler, ctx);
	return { compiler, reads };
}

const page = (dir: string) => path.join(root, 'src/routes', dir, '+page.svelte');
const lib = (rel: string) => path.join(root, 'src/lib', rel);

async function client_resolve(
	compiler: InstanceType<typeof Compiler>,
	source: string,
	importer: string
) {
	return compiler.resolve_id(source, importer, { ssr: false, resolve });
}

beforeAll(() => {
	root = fs.mkdtempSync(path.join(os.tmpdir(), 'og-registry-reach-'));
	write('src/routes/+layout.ts', 'export const csr = false;\n');
	write('src/lib/Block.svelte', '<p>block</p>\n');
	write(
		'src/lib/registry.ts',
		`${dedent`
			import Block from './Block.svelte' with { wake: 'visible' };
			export const blocks = { block: Block };
		`}\n`
	);

	// (1) wide fan-out over a deep shared chain, reaching no registry
	const barrel: string[] = [];
	for (let i = 0; i < FAN; i++) {
		write(
			`src/lib/fan/m${i}.ts`,
			`${dedent`
			import { c } from '../chain/c0';
			export const m${i} = c;
		`}\n`
		);
		barrel.push(`export * from './fan/m${i}';\n`);
	}
	write('src/lib/barrel.ts', barrel.join(''));
	for (let d = 0; d < DEPTH; d++) {
		const next =
			d + 1 < DEPTH
				? `${dedent`
					import { c as n } from './c${d + 1}';
					export const c = n;
				`}\n`
				: 'export const c = 1;\n';
		write(`src/lib/chain/c${d}.ts`, next);
	}
	write(
		'src/routes/fan/+page.svelte',
		`${dedent`
			<script>
				import * as b from '$lib/barrel';
			</script>
		`}\n`
	);

	// (2) a registry behind a plain helper
	write(
		'src/lib/factory.ts',
		`${dedent`
			import { blocks } from './registry';
			export const pick = (k: string) => blocks[k];
		`}\n`
	);
	write(
		'src/routes/helper/+page.svelte',
		`${dedent`
			<script>
				import { pick } from '$lib/factory';
			</script>
		`}\n`
	);

	// (3) cycles: a → b → a with b → registry; x → y → x reaching nothing
	write(
		'src/lib/cyc/a.ts',
		`${dedent`
		import { b } from './b';
		export const a = () => b;
	`}\n`
	);
	write(
		'src/lib/cyc/b.ts',
		`${dedent`
			import { a } from './a';
			import { blocks } from '../registry';
			export const b = () => [a, blocks];
		`}\n`
	);
	write(
		'src/lib/cyc/x.ts',
		`${dedent`
		import { y } from './y';
		export const x = () => y;
	`}\n`
	);
	write(
		'src/lib/cyc/y.ts',
		`${dedent`
			import { x } from './x';
			import { c } from '../chain/c0';
			export const y = () => [x, c];
		`}\n`
	);
	write('src/routes/cyc/+page.svelte', '<p>cyc</p>\n');

	// (4) registries Kit or vite-plugin-svelte own, and one reached only through a package
	const registry_src = fs.readFileSync(lib('registry.ts'), 'utf8');
	write('src/lib/edge/r.remote.ts', registry_src.replace('./Block', '../Block'));
	write('src/lib/server/r.ts', registry_src.replace('./Block', '../Block'));
	write('src/lib/edge/r.svelte.ts', registry_src.replace('./Block', '../Block'));
	write('node_modules/pkg/index.ts', `export { blocks } from '../../src/lib/registry';\n`);
	write('src/lib/edge/via-pkg.ts', `export { blocks } from '../../../node_modules/pkg/index';\n`);

	// (5) rings of diamonds: j0 → a1,b1 → j1 → … → jN → j0; in `live`, jN also imports the registry
	for (const ring of ['dead', 'live'])
		for (let i = 0; i <= RING; i++) {
			const far =
				ring === 'live'
					? dedent`
							import { j } from './j0';
							import { blocks } from '../../registry';
							export const jN = [j, blocks];
						`
					: dedent`
							import { j } from './j0';
							export const jN = j;
						`;
			const link = dedent`
				import { a } from './a${i + 1}';
				import { b } from './b${i + 1}';
				export const j = [a, b];
			`;
			write(`src/lib/ring/${ring}/j${i}.ts`, `${i < RING ? link : far}\n`);
			if (i > 0)
				for (const x of ['a', 'b'])
					write(
						`src/lib/ring/${ring}/${x}${i}.ts`,
						`${dedent`
							import { j } from './j${i}';
							export const ${x} = j;
						`}\n`
					);
		}
});

afterAll(() => {
	fs.rmSync(root, { recursive: true, force: true });
});

describe('registry reach walk', () => {
	test('a wide fan-out over a deep shared chain reads each module once, and stays shared', async () => {
		const { compiler, reads } = make_compiler();
		// the build's prescan reads the source tree once on its own; count only the walk's reads
		compiler.prescan();
		reads.clear();
		expect(await client_resolve(compiler, './../../lib/barrel', page('fan'))).toBeNull();
		for (let i = 0; i < FAN; i++)
			expect(reads.get(lib(`fan/m${i}.ts`)) ?? 0).toBeLessThanOrEqual(1);
		for (let d = 0; d < DEPTH; d++)
			expect(reads.get(lib(`chain/c${d}.ts`)) ?? 0).toBeLessThanOrEqual(1);
		// a second host asking again answers from the memo: no new reads
		const before = [...reads.values()].reduce((a, b) => a + b, 0);
		expect(await client_resolve(compiler, './../../lib/fan/m3', page('fan'))).toBeNull();
		expect([...reads.values()].reduce((a, b) => a + b, 0)).toBe(before);
	});

	test('cycles: the far side reaching a registry wins from either entry; a dead cycle stays negative', async () => {
		const { compiler } = make_compiler();
		expect(await client_resolve(compiler, './../../lib/cyc/a', page('cyc'))).toBe(
			lib('cyc/a.ts') + QUERY
		);
		expect(await client_resolve(compiler, './../../lib/cyc/b', page('cyc'))).toBe(
			lib('cyc/b.ts') + QUERY
		);
		const fresh = make_compiler().compiler;
		// entered from b first this time: a must not be memoized negative while b is still open
		expect(await client_resolve(fresh, './../../lib/cyc/b', page('cyc'))).toBe(
			lib('cyc/b.ts') + QUERY
		);
		expect(await client_resolve(fresh, './../../lib/cyc/a', page('cyc'))).toBe(
			lib('cyc/a.ts') + QUERY
		);
		expect(await client_resolve(compiler, './../../lib/cyc/x', page('cyc'))).toBeNull();
		expect(await client_resolve(compiler, './../../lib/cyc/y', page('cyc'))).toBeNull();
	});

	test("a csr=false page's option module shares its page's world", async () => {
		const { compiler } = make_compiler();
		const page_ts = path.join(root, 'src/routes/helper/+page.ts');
		expect(await client_resolve(compiler, './../../lib/registry', page_ts)).toBe(
			lib('registry.ts') + QUERY
		);
	});

	test('a remote, server-only or rune module never forks, registry or not', async () => {
		const { compiler } = make_compiler();
		for (const spec of [
			'./../../lib/edge/r.remote',
			'./../../lib/server/r',
			'./../../lib/edge/r.svelte'
		])
			expect(await client_resolve(compiler, spec, page('helper')), spec).toBeNull();
	});

	test("a package's internals are not walked, even toward a registry", async () => {
		const { compiler } = make_compiler();
		expect(await client_resolve(compiler, './../../lib/edge/via-pkg', page('helper'))).toBeNull();
	});

	test('each edge is resolved once a build, and a resolver that refuses one forks nothing', async () => {
		const { compiler } = make_compiler();
		let calls = 0;
		const counted = async (s: string, i: string) => {
			calls++;
			return resolve(s, i);
		};
		const ask = () =>
			compiler.resolve_id('./../../lib/factory', page('helper'), { ssr: false, resolve: counted });
		expect(await ask()).toBe(lib('factory.ts') + QUERY);
		const after_first = calls;
		expect(await ask()).toBe(lib('factory.ts') + QUERY);
		expect(calls).toBe(after_first);
		const refusing = async () => {
			throw new Error('refused');
		};
		expect(
			await make_compiler().compiler.resolve_id('./../../lib/factory', page('helper'), {
				ssr: false,
				resolve: refusing
			})
		).toBeNull();
	});

	test('one import cycle of diamonds is walked in time linear in its files and edges', async () => {
		const files = 3 * RING + 1;
		const edges = 4 * RING + 1;
		for (const ring of ['dead', 'live']) {
			const { compiler } = make_compiler();
			compiler.prescan();
			const index = compiler.program.host_index;
			const has = index.has.bind(index);
			let visits = 0;
			index.has = (key: string) => {
				visits++;
				return has(key);
			};
			const got = await client_resolve(compiler, `./../../lib/ring/${ring}/j0`, page('cyc'));
			expect(visits, `${ring}: ${files} files, ${edges} edges`).toBeLessThanOrEqual(
				4 * (files + edges)
			);
			const member = (rel: string) => lib(`ring/${ring}/${rel}.ts`);
			const expected = (rel: string) => (ring === 'live' ? member(rel) + QUERY : null);
			expect(got).toBe(expected('j0'));
			const after = visits;
			for (const rel of ['a1', 'b7', `j${RING}`, 'j3'])
				expect(
					await client_resolve(compiler, `./../../lib/ring/${ring}/${rel}`, page('cyc')),
					rel
				).toBe(expected(rel));
			expect(
				visits - after,
				`${ring}: each member answers in one step at most`
			).toBeLessThanOrEqual(4);
		}
	});

	test('any import graph: each module reaches a registry exactly when a plain graph search says so', async () => {
		const MODS = ['m0', 'm1', 'm2', 'm3', 'm4', 'm5'];
		const mod = fc.record({ imports: fc.subarray(MODS), registry: fc.boolean() });
		let run = 0;
		await fc.assert(
			fc.asyncProperty(
				fc.tuple(...MODS.map(() => mod)),
				fc.shuffledSubarray(MODS, { minLength: MODS.length }),
				async (mods, order) => {
					const dir = `rand/r${run++}`;
					mods.forEach((m, i) => {
						const lines = m.imports.map((s, k) => `import { v as v${k} } from './${s}';`);
						if (m.registry) lines.push(`import { blocks } from '../../registry';`);
						lines.push('export const v = 1;', '');
						write(`src/lib/${dir}/${MODS[i]}.ts`, lines.join('\n'));
					});
					const reaches = (start: string) => {
						const seen = new Set<string>();
						const visit = (name: string): boolean => {
							if (seen.has(name)) return false;
							seen.add(name);
							const m = mods[MODS.indexOf(name)];
							return m.registry || m.imports.some(visit);
						};
						return visit(start);
					};
					const { compiler } = make_compiler();
					for (const name of order) {
						const got = await client_resolve(compiler, `./../../lib/${dir}/${name}`, page('cyc'));
						const file = lib(`${dir}/${name}.ts`);
						expect(got, `${name} in ${JSON.stringify(mods)}`).toBe(
							reaches(name) ? file + QUERY : null
						);
					}
				}
			),
			{
				seed: Number(process.env.OGYGIA_FUZZ_SEED ?? 5),
				numRuns: Number(process.env.OGYGIA_FUZZ_RUNS ?? 150)
			}
		);
	}, 20_000);
});
