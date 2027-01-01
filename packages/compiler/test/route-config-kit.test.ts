import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { dedent } from '@ogygia/core/contract';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, symlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { read_route_config, page_route_config, route_reader } from '../src/kit.ts';
import { node_fs } from '../src/fs.ts';
import { resolve_plugins } from '../src/vite/plugin-api.ts';
import { route_config_module } from '../src/link/caps.ts';
import {
	route_config,
	set_page_route_config,
	clear_route_config
} from '../../core/src/plugin/routes.ts';

// ─────────────────────────────────────────────────────────────────────────────
// ROUTE CONFIG in Kit's file world — the keys a plugin claims inside Kit's own `config` page option
// (`export const config = { postrender: false }`; postrender's key is the example used here).
//
// Merged exactly the way Kit merges `config` at run time (layouts root → leaf, then the page; at each
// level the universal module, then the server one; later wins, top level only). A route that sets
// nothing carries no value (the plugin's own default applies at run time). Nothing is stripped: Kit
// accepts any key inside `config`. This suite pins the read, the merge, and the run-time answer.
// ─────────────────────────────────────────────────────────────────────────────

/** The disk, read through a reader of its own per test (a fresh set of answers). */
let R = route_reader(node_fs);
const dirs: string[] = [];
beforeEach(() => {
	R = route_reader({ ...node_fs });
});
afterEach(() => {
	for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
	clear_route_config();
});

/** Materialize a routes tree: `{ 'a/+page.svelte': '...' }` → tmp routes dir. */
function routes(files: Record<string, string>): string {
	const root = mkdtempSync(join(tmpdir(), 'og-route-config-'));
	dirs.push(root);
	for (const [rel, content] of Object.entries(files)) {
		const abs = join(root, rel);
		mkdirSync(join(abs, '..'), { recursive: true });
		writeFileSync(abs, content);
	}
	return root;
}

const KEYS = ['postrender'];

/** The value the postrender plugin acts on: the merged one, else its vite-config `default`. */
const effective = (
	config: Record<string, Record<string, unknown>>,
	id: string,
	fallback: boolean
) => {
	const v = config[id]?.postrender;
	return typeof v === 'boolean' ? v : fallback;
};

describe('read_route_config — export shapes', () => {
	it('reads the claimed key out of the object, typed or not; absent everywhere else', () => {
		const dir = routes({
			'on/+page.ts': 'export const config = { postrender: true };',
			'off/+page.ts': "export const config = { runtime: 'edge', postrender: false };",
			'typed/+page.ts':
				"import type { Config } from '@sveltejs/kit';\nexport const config: Config = { postrender: false };",
			'satisfies/+page.ts': 'export const config = { postrender: false } satisfies Config;',
			'const/+page.ts': "export const config = { 'postrender': true } as const;",
			'load/+page.server.ts': 'export const load = () => ({});',
			'commented/+page.ts':
				'// export const config = { postrender: true }\nexport const load = () => ({});',
			'other/+page.ts': 'export const config = { runtime: "edge" };'
		});
		const read = (f: string) => read_route_config(R, join(dir, f), KEYS);
		expect(read('on/+page.ts')).toEqual({ postrender: true });
		expect(read('off/+page.ts')).toEqual({ postrender: false }); // unclaimed keys stay Kit's
		expect(read('typed/+page.ts')).toEqual({ postrender: false });
		expect(read('satisfies/+page.ts')).toEqual({ postrender: false });
		expect(read('const/+page.ts')).toEqual({ postrender: true });
		expect(read('load/+page.server.ts')).toEqual({});
		expect(read('commented/+page.ts')).toEqual({});
		expect(read('other/+page.ts')).toEqual({});
		expect(read('nope/+page.ts')).toEqual({}); // absent file
	});

	it('a claimed key with a computed value is a build error naming the file and key', () => {
		const dir = routes({ 'a/+page.ts': 'export const config = { postrender: !dev };' });
		expect(() => read_route_config(R, join(dir, 'a/+page.ts'), KEYS)).toThrow(
			/config\.postrender` must be a literal/
		);
	});

	it('a regular expression or a bigint is no plain literal: a build error too', () => {
		for (const value of ['/x/', '1n']) {
			const dir = routes({ 'a/+page.ts': `export const config = { postrender: ${value} };` });
			expect(() => read_route_config(R, join(dir, 'a/+page.ts'), KEYS), value).toThrow(
				/config\.postrender` must be a literal/
			);
		}
	});

	it('an object or array of literals is read whole, nested as written', () => {
		const dir = routes({
			'a/+page.ts': dedent`
				export const config = {
					postrender: { keep: true, fresh: { ttl: 60 * 5, 'swr': 30 }, forms: ['document', 'data'] as const, note: null }!
				};
			`
		});
		expect(read_route_config(R, join(dir, 'a/+page.ts'), KEYS)).toEqual({
			postrender: {
				keep: true,
				fresh: { ttl: 300, swr: 30 },
				forms: ['document', 'data'],
				note: null
			}
		});
	});

	it('anything computed inside an object is a build error naming where it is', () => {
		const cases: [string, RegExp][] = [
			['{ fresh: { ttl: TTL } }', /config\.postrender\.fresh\.ttl` must be a literal/],
			['{ forms: [...FORMS] }', /config\.postrender\.forms\[0\]` must be a literal/],
			['{ forms: [, "data"] }', /config\.postrender\.forms\[0\]` must be a literal/],
			['{ ...base }', /config\.postrender` must be a literal/],
			['{ [key]: true }', /config\.postrender` must be a literal/],
			['{ keep }', /config\.postrender\.keep` must be a literal/],
			['{ get keep() { return true; } }', /config\.postrender` must be a literal/],
			['{ keep() {} }', /config\.postrender` must be a literal/],
			['{ __proto__: { keep: true } }', /config\.postrender` must be a literal/]
		];
		for (const [value, error] of cases) {
			const dir = routes({ 'a/+page.ts': `export const config = { postrender: ${value} };` });
			expect(() => read_route_config(R, join(dir, 'a/+page.ts'), KEYS), value).toThrow(error);
		}
	});

	it('nothing is stripped: the route module stays exactly what Kit reads', () => {
		const src = `${dedent`
			export const config = { postrender: false };
			export const load = () => ({});
		`}\n`;
		const dir = routes({ 'a/+page.ts': src });
		read_route_config(R, join(dir, 'a/+page.ts'), KEYS);
		expect(readFileSync(join(dir, 'a/+page.ts'), 'utf8')).toBe(src);
	});
});

describe('page_route_config — Kit’s merge', () => {
	it('a layout sets the key, children inherit it, a page overrides it; unset is absent', () => {
		const dir = routes({
			'+page.svelte': '<h1>home</h1>', // nothing set → absent
			'docs/+layout.ts': 'export const config = { postrender: true };', // the subtree on
			'docs/+page.svelte': '<h1>docs</h1>', // inherits → true
			'docs/guide/+page.svelte': '<h1>guide</h1>', // inherits deeper → true
			'docs/draft/+page.svelte': '<h1>draft</h1>',
			'docs/draft/+page.ts': 'export const config = { postrender: false };' // page wins → false
		});
		const config = page_route_config(R, dir, KEYS);
		expect(config).toEqual({
			'/': {},
			'/docs': { postrender: true },
			'/docs/guide': { postrender: true },
			'/docs/draft': { postrender: false }
		});
		// with the plugin's `default: false` applied at run time, only the pages set true store
		expect(effective(config, '/', false)).toBe(false);
		expect(effective(config, '/docs/guide', false)).toBe(true);
		expect(effective(config, '/docs/draft', false)).toBe(false);
	});

	it('at one level the server module beats the universal module, as in Kit', () => {
		const dir = routes({
			'a/+page.svelte': '<h1>a</h1>',
			'a/+page.server.ts': 'export const config = { postrender: true };',
			'a/+page.ts': 'export const config = { postrender: false };',
			'b/+layout.server.ts': 'export const config = { postrender: false };',
			'b/+layout.ts': 'export const config = { postrender: true };',
			'b/+page.svelte': '<h1>b</h1>'
		});
		const config = page_route_config(R, dir, KEYS);
		expect(config['/a']).toEqual({ postrender: true });
		expect(config['/b']).toEqual({ postrender: false });
	});

	it('the merge is per key: a deeper config without the key keeps the outer value', () => {
		const dir = routes({
			'+layout.ts': 'export const config = { postrender: false, other: 1 };',
			'a/+page.svelte': '<h1>a</h1>',
			'a/+page.ts': "export const config = { runtime: 'edge', other: 2 };"
		});
		const config = page_route_config(R, dir, ['postrender', 'other']);
		expect(config['/a']).toEqual({ postrender: false, other: 2 });
	});

	it('a redirect-only route (a `+page.server.ts` with no component) is a page too', () => {
		const dir = routes({
			'old/+page.server.ts':
				'export const config = { postrender: true };\nexport const load = () => { throw 1; };'
		});
		expect(page_route_config(R, dir, KEYS)['/old']).toEqual({ postrender: true });
	});

	it('strips (group) segments so the id matches Kit route.id normalization', () => {
		const dir = routes({
			'(app)/dash/+page.svelte': '<h1>dash</h1>',
			'(app)/dash/+page.ts': 'export const config = { postrender: true };'
		});
		const config = page_route_config(R, dir, KEYS);
		expect(config['/dash']).toEqual({ postrender: true });
		expect(config['/(app)/dash']).toBeUndefined();
	});

	it('baked values answer at run time by Kit route.id (groups and all); unset = undefined', () => {
		const dir = routes({
			'+page.svelte': '<h1>home</h1>',
			'(app)/dash/+page.svelte': '<h1>dash</h1>',
			'(app)/dash/+page.ts': 'export const config = { postrender: false };'
		});
		set_page_route_config(page_route_config(R, dir, KEYS));
		expect(route_config('postrender', '/(app)/dash', '/dash')).toBe(false);
		expect(route_config('postrender', '/', '/')).toBe(undefined);
		expect(route_config('postrender', null, '/dash')).toBe(undefined); // no route: never '/'
	});
});

describe('a package that claims a key in its manifest', () => {
	/** An app that depends on the real `@ogygia/postrender`, linked the way a workspace installs it. */
	function app_with_postrender(files: Record<string, string>): { root: string; routes: string } {
		const root = routes({
			'package.json': JSON.stringify({ dependencies: { '@ogygia/postrender': '*' } }),
			...Object.fromEntries(Object.entries(files).map(([f, c]) => [`src/routes/${f}`, c]))
		});
		mkdirSync(join(root, 'node_modules/@ogygia'), { recursive: true });
		symlinkSync(
			fileURLToPath(new URL('../../postrender', import.meta.url)),
			join(root, 'node_modules/@ogygia/postrender'),
			'dir'
		);
		return { root, routes: join(root, 'src/routes') };
	}

	it("a Kit page's config.postrender object reaches ctx.routeConfig when the app depends on postrender", () => {
		const app = app_with_postrender({
			'blog/+page.svelte': '<h1>blog</h1>',
			'blog/+page.server.ts':
				"export const config = { postrender: { keep: 'with-credentials', fresh: { ttl: 300, swr: 30 }, forms: ['document', 'data'] } };"
		});
		const keys = resolve_plugins([], app.root, false).route_config;
		const module = route_config_module(true, R, app.routes, keys);
		set_page_route_config(
			JSON.parse(module.slice('export const route_config = '.length, -1)) as Record<
				string,
				Record<string, unknown>
			>
		);
		expect(route_config('postrender', '/blog', '/blog')).toEqual({
			keep: 'with-credentials',
			fresh: { ttl: 300, swr: 30 },
			forms: ['document', 'data']
		});
	});

	it('a manifest whose routeConfig is not a list of keys stops the build, naming the package', () => {
		const root = routes({
			'package.json': JSON.stringify({ dependencies: { 'some-store': '*' } }),
			'node_modules/some-store/package.json': JSON.stringify({
				name: 'some-store',
				ogygia: { routeConfig: 'postrender' }
			})
		});
		expect(() => resolve_plugins([], root, false)).toThrow(
			/some-store: `"ogygia": \{ "routeConfig": \[…\] \}` must be an array/
		);
	});

	it('a key a package claims in its manifest and a plugin claims too is refused, naming both', () => {
		const app = app_with_postrender({});
		expect(() =>
			resolve_plugins(
				[{ name: '@ogygia/postrender', build: (b) => b.routeConfig('postrender') }],
				app.root,
				false
			)
		).not.toThrow();
		const other = routes({
			'package.json': JSON.stringify({ dependencies: { 'some-store': '*' } }),
			'node_modules/some-store/package.json': JSON.stringify({
				name: 'some-store',
				ogygia: { routeConfig: ['postrender'] }
			})
		});
		mkdirSync(join(other, 'node_modules/@ogygia'), { recursive: true });
		symlinkSync(
			fileURLToPath(new URL('../../postrender', import.meta.url)),
			join(other, 'node_modules/@ogygia/postrender'),
			'dir'
		);
		expect(() =>
			resolve_plugins(
				[{ name: '@ogygia/postrender', build: (b) => b.routeConfig('postrender') }],
				other,
				false
			)
		).toThrow(/claimed by both `@ogygia\/postrender` and `some-store`/);
	});

	it('an app with no package claiming a key bakes nothing, as before', () => {
		const root = routes({
			'package.json': JSON.stringify({ dependencies: {} }),
			'src/routes/a/+page.ts': 'export const config = { postrender: { keep: true } };'
		});
		const keys = resolve_plugins([], root, false).route_config;
		expect(keys).toEqual([]);
		expect(route_config_module(true, R, join(root, 'src/routes'), keys)).toBe(
			'export const route_config = {};'
		);
	});
});
