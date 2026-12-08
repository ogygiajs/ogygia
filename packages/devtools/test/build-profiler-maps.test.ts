import { describe, expect, it, vi } from 'vitest';
import { dedent } from '@ogygia/core/plugin/utils';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fill_profiler_maps } from '../src/build/profiler-maps.ts';
import {
	PROFILER_MAPS_PLACEHOLDER,
	PROFILER_MAPS_GZ_PREFIX as GZ_PREFIX
} from '@ogygia/compiler/ids';
import {
	embedded_files,
	embedded_key,
	embedded_source,
	load_embedded_maps
} from '../src/profiler/embedded-maps.ts';

// a build's embedded maps: the app's own file, a workspace package's `src/` (reached by `../`), a
// dependency
vi.mock('ogygia:server/profiler-maps', () => ({
	profiler_maps: JSON.stringify({
		v: 1,
		modules: {},
		maps: {
			'chunks/x.js': JSON.stringify({
				version: 3,
				sources: [
					'../../../../src/lib/x.ts',
					'../../../../../../packages/kit/src/hooks.ts',
					'../../../../node_modules/lib/src/index.js'
				],
				sourcesContent: ['app x', 'package hooks', 'dependency'],
				mappings: ''
			}),
			'entries/pages/_page.svelte.js': JSON.stringify({
				version: 3,
				sources: ['../../../../../src/routes/+page.svelte', '../../../../../src/hooks.ts'],
				sourcesContent: ['app page', 'app hooks'],
				mappings: ''
			})
		}
	})
}));
import { module_imports, route_imports } from '../src/profiler/route-imports.ts';
import { sourcemap_resolver } from '../src/profiler/analyze.ts';

// The profiler's maps travel inside the code, so any adapter ships them; a map that points at another
// built file is followed one step further.

describe('fill_profiler_maps', () => {
	it("writes the module map and every chunk's map into the placeholder, and nothing else changes", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'og-maps-'));
		fs.mkdirSync(path.join(dir, 'chunks'));
		const lib = `${dedent`
			//#region src/lib/a.ts
			function a() {}
			//#endregion
		`}\n`;
		fs.writeFileSync(path.join(dir, 'chunks/a.js'), lib);
		// the server output sits at <root>/out; the map names the app file, a package, and data
		fs.writeFileSync(
			path.join(dir, 'chunks/a.js.map'),
			JSON.stringify({
				version: 3,
				sources: ['../../src/lib/a.ts', '../../node_modules/p/i.js', '../../src/lib/d.json'],
				sourcesContent: ['app text', 'package text', '{"big":1}'],
				mappings: 'AAAA'
			})
		);
		fs.writeFileSync(path.join(dir, 'chunks/data.js'), 'var d = {};\n');
		fs.writeFileSync(
			path.join(dir, 'chunks/data.js.map'),
			JSON.stringify({ version: 3, sources: ['../../src/d.json'], mappings: 'AAAA' })
		);
		const maps_code = `${dedent`
			var maps = "${PROFILER_MAPS_PLACEHOLDER}";
			export { maps as default };
		`}\n`;
		fs.writeFileSync(path.join(dir, 'chunks/profiler-maps.js'), maps_code);
		const bundle = {
			'chunks/a.js': {
				type: 'chunk',
				fileName: 'chunks/a.js',
				code: lib,
				modules: {
					[path.join(path.dirname(dir), 'src/lib/a.ts')]: { code: 'function a() {}\n' }
				}
			},
			'chunks/data.js': { type: 'chunk', fileName: 'chunks/data.js', code: '', modules: {} },
			'chunks/profiler-maps.js': {
				type: 'chunk',
				fileName: 'chunks/profiler-maps.js',
				code: maps_code,
				modules: {}
			}
		};
		expect(fill_profiler_maps(dir, bundle, path.dirname(dir))).toBe(true);
		const out = fs.readFileSync(path.join(dir, 'chunks/profiler-maps.js'), 'utf8');
		expect(out).not.toContain(PROFILER_MAPS_PLACEHOLDER);
		// the module's value is one string: gzipped JSON, base64
		const literal: string = JSON.parse(out.slice(out.indexOf('= ') + 2, out.indexOf(';\n')));
		expect(literal.startsWith(GZ_PREFIX)).toBe(true);
		const payload = JSON.parse(
			zlib.gunzipSync(Buffer.from(literal.slice(GZ_PREFIX.length), 'base64')).toString('utf8')
		);
		expect(payload.v).toBe(1);
		expect(payload.modules['chunks/a.js']).toEqual([[2, 2, 'src/lib/a.ts']]);
		const a = JSON.parse(payload.maps['chunks/a.js']);
		expect(a.sources).toHaveLength(3);
		// only the app's own code keeps its text; a map of data alone is left out
		expect(a.sourcesContent).toEqual(['app text', null, null]);
		expect(payload.maps['chunks/data.js']).toBeUndefined();
		// the other chunk is untouched
		expect(fs.readFileSync(path.join(dir, 'chunks/a.js'), 'utf8')).toBe(lib);
	});

	it("embeds the browser's maps for the app's own chunks from the stash, and removes the stash", () => {
		const root = fs.mkdtempSync(path.join(os.tmpdir(), 'og-cmaps-'));
		const dir = path.join(root, '.svelte-kit/output/server');
		const stash = path.join(root, '.svelte-kit/ogygia-client-maps/_app/immutable');
		fs.mkdirSync(path.join(dir, 'chunks'), { recursive: true });
		fs.mkdirSync(path.join(stash, 'chunks'), { recursive: true });
		// an island's chunk (the app's code, 5 folders below the root) and a runtime-only chunk
		fs.writeFileSync(
			path.join(stash, 'og-region.a1.Hh12.js.map'),
			JSON.stringify({
				version: 3,
				sources: ['../../../../../src/lib/Save.svelte'],
				sourcesContent: ['<script>function save() {}</script>'],
				names: ['save'],
				mappings: 'AAAAA'
			})
		);
		fs.writeFileSync(
			path.join(stash, 'chunks/rt.js.map'),
			JSON.stringify({
				version: 3,
				sources: ['../../../../../../node_modules/svelte/src/x.js'],
				mappings: 'AAAA'
			})
		);
		const maps_code = `${dedent`
			var maps = "${PROFILER_MAPS_PLACEHOLDER}";
			export { maps as default };
		`}\n`;
		fs.writeFileSync(path.join(dir, 'chunks/profiler-maps.js'), maps_code);
		const bundle = {
			'chunks/profiler-maps.js': {
				type: 'chunk',
				fileName: 'chunks/profiler-maps.js',
				code: maps_code,
				modules: {}
			}
		};
		expect(fill_profiler_maps(dir, bundle, root)).toBe(true);
		const out = fs.readFileSync(path.join(dir, 'chunks/profiler-maps.js'), 'utf8');
		const literal: string = JSON.parse(out.slice(out.indexOf('= ') + 2, out.indexOf(';\n')));
		const payload = JSON.parse(
			zlib.gunzipSync(Buffer.from(literal.slice(GZ_PREFIX.length), 'base64')).toString('utf8')
		);
		const island = payload.maps['client/_app/immutable/og-region.a1.Hh12.js'];
		expect(island).toBeDefined();
		expect(JSON.parse(island).sourcesContent).toEqual(['<script>function save() {}</script>']);
		// a chunk with none of the app's code is left out
		expect(payload.maps['client/_app/immutable/chunks/rt.js']).toBeUndefined();
		// the stash is gone: nothing of it can reach a deploy
		expect(fs.existsSync(path.join(root, '.svelte-kit/ogygia-client-maps'))).toBe(false);
	});
});

describe('embedded_key', () => {
	it("a script's path under the server output, from Kit's output or an adapter map's source", () => {
		expect(embedded_key('/var/task/apps/web/.svelte-kit/output/server/chunks/x.js')).toBe(
			'chunks/x.js'
		);
		expect(embedded_key('/app/.svelte-kit/output/server/entries/pages/_page.svelte.js')).toBe(
			'entries/pages/_page.svelte.js'
		);
		expect(embedded_key('/app/build/server/chunks/x-abc.js')).toBeUndefined();
	});
	it('a browser chunk: the same key from a local copy of the client output or from its URL', () => {
		const key = 'client/_app/immutable/og-region.0788ed45be5e.BwceK2yv.js';
		expect(
			embedded_key('/srv/app/build/client/_app/immutable/og-region.0788ed45be5e.BwceK2yv.js')
		).toBe(key);
		expect(
			embedded_key(
				'/app/.svelte-kit/output/client/_app/immutable/og-region.0788ed45be5e.BwceK2yv.js'
			)
		).toBe(key);
		expect(
			embedded_key('https://site.test/_app/immutable/og-region.0788ed45be5e.BwceK2yv.js?v=2')
		).toBe(key);
		// a custom app dir, a nested chunk
		expect(embedded_key('https://site.test/base/assets/immutable/chunks/Ab12.js')).toBe(
			'client/assets/immutable/chunks/Ab12.js'
		);
		// not a content-named browser file
		expect(embedded_key('https://site.test/favicon.png')).toBeUndefined();
	});
});

describe('the resolver follows a map to another built file', () => {
	it("adapter chunk → Kit's chunk → the source", () => {
		// the adapter's chunk maps its line 0 to Kit's chunk line 0; Kit's chunk maps line 0 to src line 4
		const files: Record<string, string> = {
			'/app/build/server/chunks/x.js.map': JSON.stringify({
				version: 3,
				sources: ['../../../.svelte-kit/output/server/chunks/x.js'],
				mappings: 'AAAA'
			}),
			'/app/.svelte-kit/output/server/chunks/x.js.map': JSON.stringify({
				version: 3,
				sources: ['../../../../src/lib/x.ts'],
				mappings: 'AAIA'
			})
		};
		const r = sourcemap_resolver((p) => files[p]);
		expect(r.resolve('/app/build/server/chunks/x.js', 0, 0)).toMatchObject({
			source: '/app/src/lib/x.ts',
			line: 5
		});
	});
});

describe('embedded_source', () => {
	it("only the app's own src/ files: a package's src/ and a dependency are not filed under the app", async () => {
		expect(await load_embedded_maps()).not.toBeNull();
		expect(embedded_files().sort()).toEqual(['hooks.ts', 'lib/x.ts', 'routes/+page.svelte']);
		// the package's `src/hooks.ts` did not take the app's name
		expect(embedded_source('src/hooks.ts')).toBe('app hooks');
		expect(embedded_source('lib/x.ts')).toBe('app x');
		// an absolute path counts only under an app root a chunk path named
		embedded_key('/deploy/.svelte-kit/output/server/chunks/x.js');
		expect(embedded_source('/deploy/src/lib/x.ts')).toBe('app x');
		expect(embedded_source('/elsewhere/packages/kit/src/hooks.ts')).toBeUndefined();
		expect(embedded_source('/deploy/node_modules/lib/src/index.js')).toBeUndefined();
	});
});

describe('a chunk with no map', () => {
	it("the module map's script module at the line, its lines found by their text", () => {
		const files: Record<string, string> = {
			'/app/.svelte-kit/output/server/chunks/a.js': dedent`
				import { x } from './b.js';
				//#region src/lib/load.ts
				async function load() {
					const a = await get("a");
					const b = await get("b");
					return { a, b };
				}
				//#endregion
			`,
			'/app/src/lib/load.ts': dedent`
				import { get } from './get';

				export async function load(): Promise<Data> {
					const a = await get('a');
					const b = await get('b');
					return { a, b };
				}
			`
		};
		const r = sourcemap_resolver(
			(p) => files[p],
			(chunk, line) =>
				chunk.endsWith('chunks/a.js') && line >= 3 && line <= 7
					? { source: '/app/src/lib/load.ts', text: true }
					: chunk.endsWith('chunks/a.js') && line === 1
						? { source: '/app/node_modules/kit/src/runtime/fetch.js', text: false }
						: undefined
		);
		const at = (l: number) => r.resolve('/app/.svelte-kit/output/server/chunks/a.js', l - 1, 0);
		expect(at(4)).toMatchObject({ source: '/app/src/lib/load.ts', line: 4, text: true });
		expect(at(5)?.line).toBe(5);
		// the function's own line lost its types: found by the name it declares
		expect(at(3)?.line).toBe(3);
		// a line the build changed: from the nearest matched line above it
		expect(r.text_nearby('/app/.svelte-kit/output/server/chunks/a.js', 6, 2)).toBe(7);
		// a package's module at the line: named by its path, with no line
		expect(at(1)).toEqual({
			source: '/app/node_modules/kit/src/runtime/fetch.js',
			line: 0,
			column: 0
		});
		expect(at(2)).toBeUndefined();
		// no hook: as before, the chunk's own line
		expect(
			sourcemap_resolver((p) => files[p]).resolve(
				'/app/.svelte-kit/output/server/chunks/a.js',
				3,
				0
			)
		).toBeUndefined();
	});
});

describe('a chunk with no map: what a build does to lines', () => {
	it('types stripped, two lines folded into one, one line wrapped over five', () => {
		const chunk = '/app/.svelte-kit/output/server/entries/pages/p/_page.server.ts.js';
		const files: Record<string, string> = {
			[chunk]: dedent`
				//#region src/routes/p/+page.server.ts
				var prerender = false;
				async function get(origin, name, ms) {
					return (await fetch(\`\${origin}/api/\${name}?ms=\${ms}\`)).json();
				}
				var load = async ({ url, fetch }) => {
					const [nav, crumbs, recs] = await Promise.all([
						get(url.origin, "nav", 10),
						get(url.origin, "recs-slow", 80)
					]);
					return {
						nav,
						recs
					};
				};
				//#endregion
			`,
			'/app/src/routes/p/+page.server.ts': dedent`
				import type { PageServerLoad } from './$types';
				export const prerender = false;
				async function get(origin: string, name: string, ms: number): Promise<{ name: string }> {
					const res = await fetch(\`\${origin}/api/\${name}?ms=\${ms}\`);
					return res.json();
				}
				export const load: PageServerLoad = async ({ url, fetch }) => {
					const [nav, crumbs, recs] = await Promise.all([get(url.origin, 'nav', 10), get(url.origin, 'recs-slow', 80)]); // one line
					return { nav, recs };
				};
			`
		};
		const r = sourcemap_resolver(
			(p) => files[p],
			() => ({ source: '/app/src/routes/p/+page.server.ts', text: true })
		);
		const at = (l: number) => r.resolve(chunk, l - 1, 0)?.line;
		expect([2, 3, 4, 6, 7, 8, 9, 10, 11, 13].map(at)).toEqual([2, 3, 4, 7, 8, 8, 8, 8, 9, 9]);
	});
});

describe('module_imports', () => {
	it("a server file's $lib and relative script imports, resolved, with the files each may be; packages and components left out", () => {
		const src = dedent`
			import { readFileSync } from 'node:fs';
			import { readFlags } from '$lib/latecomer/flags';
			import {
				a,
				b
			} from '../shared/util.js';
			import Card from './Card.svelte';
			export { c } from './c.ts';
			const x = 'not/an/import';
		`;
		expect(module_imports('routes/p/+page.server.ts', src)).toEqual([
			'lib/latecomer/flags.ts',
			'lib/latecomer/flags.js',
			'lib/latecomer/flags',
			'lib/latecomer/flags/index.ts',
			'lib/latecomer/flags/index.js',
			'routes/shared/util.ts',
			'routes/shared/util.js',
			'routes/shared/util/index.ts',
			'routes/shared/util/index.js',
			'routes/p/c.ts'
		]);
	});
});

describe('route_imports', () => {
	it('an import spread over lines', () => {
		const files: Record<string, string> = {
			'routes/a/+page.svelte': dedent`
					<script>
						import Ticker from
							'$lib/a/Ticker.svelte';
						import {
							x
						} from '$lib/b/Other.svelte';
					</script>
					<p>see $lib/c/Ticker.svelte'</p>
				`
		};
		expect([...route_imports(Object.keys(files), (f) => files[f], 'Ticker')]).toEqual([
			'lib/a/Ticker.svelte'
		]);
		expect([...route_imports(Object.keys(files), (f) => files[f], 'Other')]).toEqual([
			'lib/b/Other.svelte'
		]);
	});

	it('the same-named component the route imports', () => {
		const files: Record<string, string> = {
			'routes/hell/+page.svelte': dedent`
					<script>
						import PriceTicker from '$lib/hell/PriceTicker.svelte' with { wake: 'load' };
						import Card from './Card.svelte';
					</script>
				`
		};
		expect([...route_imports(Object.keys(files), (f) => files[f], 'PriceTicker')]).toEqual([
			'lib/hell/PriceTicker.svelte'
		]);
		expect([...route_imports(Object.keys(files), (f) => files[f], 'Card')]).toEqual([
			'routes/hell/Card.svelte'
		]);
	});
});

describe('fill_profiler_maps: the module map writeBundle made', () => {
	const setup = () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'og-maps-reuse-'));
		fs.mkdirSync(path.join(dir, 'chunks'));
		const lib = 'function a_function_in_the_chunk() { return 1; }\n';
		fs.writeFileSync(path.join(dir, 'chunks/a.js'), lib);
		const maps_code = `${dedent`
			var maps = "${PROFILER_MAPS_PLACEHOLDER}";
			export { maps as default };
		`}\n`;
		fs.writeFileSync(path.join(dir, 'chunks/profiler-maps.js'), maps_code);
		const bundle = {
			'chunks/a.js': {
				type: 'chunk',
				fileName: 'chunks/a.js',
				code: lib,
				modules: { [path.join(path.dirname(dir), 'src/a.ts')]: { code: lib } }
			},
			'chunks/profiler-maps.js': {
				type: 'chunk',
				fileName: 'chunks/profiler-maps.js',
				code: maps_code,
				modules: {}
			}
		};
		const modules_of = () => {
			const out = fs.readFileSync(path.join(dir, 'chunks/profiler-maps.js'), 'utf8');
			const literal: string = JSON.parse(out.slice(out.indexOf('= ') + 2, out.indexOf(';\n')));
			return JSON.parse(
				zlib.gunzipSync(Buffer.from(literal.slice(GZ_PREFIX.length), 'base64')).toString('utf8')
			).modules;
		};
		return { dir, bundle, modules_of };
	};
	// a stand-in map: what closeBundle embeds shows whether it computed its own
	const written = {
		v: 1 as const,
		chunks: { 'chunks/a.js': [[1, 1, 'from writeBundle']] as [number, number, string][] }
	};

	it('reuses it when every chunk on disk is the code writeBundle mapped: the map is computed once', () => {
		const { dir, bundle, modules_of } = setup();
		expect(fill_profiler_maps(dir, bundle, path.dirname(dir), { written })).toBe(true);
		expect(modules_of()).toEqual(written.chunks);
	});

	it('computes its own when a plugin rewrote a chunk after writeBundle', () => {
		const { dir, bundle, modules_of } = setup();
		fs.writeFileSync(
			path.join(dir, 'chunks/a.js'),
			`${dedent`
				// rewritten
				function a_function_in_the_chunk() { return 1; }
			`}\n`
		);
		expect(fill_profiler_maps(dir, bundle, path.dirname(dir), { written })).toBe(true);
		expect(modules_of()).toEqual({ 'chunks/a.js': [[2, 2, 'src/a.ts']] });
	});

	it("a chunk that is not on disk counts as the code the build made: writeBundle's map is kept", () => {
		const { dir, bundle, modules_of } = setup();
		fs.rmSync(path.join(dir, 'chunks/a.js'));
		expect(fill_profiler_maps(dir, bundle, path.dirname(dir), { written })).toBe(true);
		expect(modules_of()).toEqual(written.chunks);
	});
});
