import { dedent } from '@ogygia/core/contract';
import path from 'node:path';
import {
	collectFoucCssReachable,
	scoped_component_css,
	type ComponentCss,
	type WalkResolve
} from '../fouc-css.ts';
import { resolve_app_spec, type AppSpecCtx } from '../app-spec.ts';
import { module_record } from '../parse/oxc.ts';
import { LITERAL_SPEC_RE } from './island-imports.ts';
import type { Edit } from '../splice.ts';
import type { ExportIndex } from '../exports/index.ts';

const PATH_SEP = /[/\\]/;
const SVELTE_RE = /\.svelte$/;
const BARREL_RE = /\.(?:ts|js|mjs)$/;
const CSS_EXT_RE = /\.css$/;
const RESOLVE_SUFFIXES = ['', '.ts', '.js', '.mjs', '.svelte', '/index.ts', '/index.js'];

export const ROUTER_CSS_KEY_PREFIX = 'rcss:';

const posix = (p: string) => p.split(PATH_SEP).join('/');
const order = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The handoff css-map key for one root component (posix-rel to the app root). */
export function router_css_key(root: string, abs: string): string {
	return ROUTER_CSS_KEY_PREFIX + posix(path.relative(root, abs));
}

/** A router page a router module imports with `import()`: registered when that import loads it. */
export interface LazyRouterRoot {
	/** The module whose `import()` loads it. */
	readonly importer: string;
	/** The `import()`'s specifier, as written. */
	readonly spec: string;
	/** The `.svelte` file it loads. */
	readonly abs: string;
}

/** A router's `.svelte` roots, by how the router reaches each. */
export interface RouterCssRoots {
	/** Imported with the router module itself: the registry imports each. Sorted. */
	readonly eager: string[];
	/** Imported with `import()` from a router module or a barrel it imports: each registers when it
	 *  loads, so the router start never loads it. Sorted by importer, then specifier. */
	readonly lazy: LazyRouterRoot[];
}

/**
 * The `.svelte` ROOTS of the app's router modules: BFS from every page module (`b.pageModules()`),
 * through the app's own `.ts`/`.js` re-exports (barrels: resolved as build DATA by the app spec
 * rule, imports untouched), collecting `.svelte` leaves. `module_specs` is the prescan's record of
 * what each module imports with itself; `lazy_specs` what a script module imports with `import()`.
 */
export function router_css_roots(
	router_modules: ReadonlySet<string>,
	module_specs: ReadonlyMap<string, readonly string[]>,
	lazy_specs: ReadonlyMap<string, readonly string[]>,
	spec_ctx: AppSpecCtx,
	exists: (p: string) => boolean
): RouterCssRoots {
	const roots = new Set<string>();
	const lazy: LazyRouterRoot[] = [];
	const visited = new Set<string>();

	const resolve_spec = (spec: string, importer: string): string | null => {
		const base = resolve_app_spec(spec.split('?')[0], importer, spec_ctx);
		if (!base) return null;
		for (const suffix of RESOLVE_SUFFIXES) {
			const candidate = path.normalize(base + suffix);
			if (exists(candidate)) return candidate;
		}
		return null;
	};

	const visit = (mod: string) => {
		if (visited.has(mod)) return;
		visited.add(mod);
		for (const spec of module_specs.get(mod) ?? []) {
			const resolved = resolve_spec(spec, mod);
			if (!resolved) continue;
			if (SVELTE_RE.test(resolved)) roots.add(resolved);
			else if (BARREL_RE.test(resolved)) visit(resolved);
		}
		if (!BARREL_RE.test(mod)) return;
		for (const spec of lazy_specs.get(mod) ?? []) {
			const resolved = resolve_spec(spec, mod);
			if (resolved && SVELTE_RE.test(resolved)) lazy.push({ importer: mod, spec, abs: resolved });
		}
	};

	for (const mod of router_modules) visit(mod);
	return {
		eager: [...roots].sort(),
		lazy: lazy.sort((a, b) => order(a.importer, b.importer) || order(a.spec, b.spec))
	};
}

/** Each `.svelte` file the router CSS covers once, eager or lazy, sorted. */
export function router_css_files(roots: RouterCssRoots): string[] {
	return [...new Set([...roots.eager, ...roots.lazy.map((r) => r.abs)])].sort();
}

/**
 * The edits that make a router module's `import()` of a lazily imported page register that page's
 * CSS when it loads (server build): `import('./Admin.svelte')` becomes
 * `__og_lazy_rcss(import('./Admin.svelte'), "rcss:src/lib/Admin.svelte")`. Empty when `importer`
 * imports no router page lazily.
 */
export function lazy_router_css_edits(
	code: string,
	importer: string,
	roots: RouterCssRoots,
	root: string
): Edit[] {
	const mine = roots.lazy.filter((r) => r.importer === importer);
	if (mine.length === 0) return [];
	const parsed = module_record(code, importer);
	if (!parsed) return [];
	const edits: Edit[] = [];
	for (const dyn of parsed.module.dynamicImports) {
		const m = LITERAL_SPEC_RE.exec(code.slice(dyn.moduleRequest.start, dyn.moduleRequest.end));
		const spec = m ? (m[1] ?? m[2] ?? m[3]) : null;
		const hit = spec === null ? undefined : mine.find((r) => r.spec === spec);
		if (!hit) continue;
		edits.push({ start: dyn.start, end: dyn.start, text: '__og_lazy_rcss(' });
		edits.push({
			start: dyn.end,
			end: dyn.end,
			text: `, ${JSON.stringify(router_css_key(root, hit.abs))})`
		});
	}
	if (edits.length === 0) return [];
	edits.push({
		start: 0,
		end: 0,
		text: `import { lazy_router_css as __og_lazy_rcss } from 'ogygia/internal/register';\n`
	});
	return edits;
}

/**
 * Emit the `ogygia:server/router-css` source. Empty (`export {}`) when the app has no router
 * modules — the router's dynamic import of this virtual then registers nothing, zero cost.
 *
 * Router routes are values rendered through `document()`, not Kit routes, so Kit never links their
 * CSS. Each root (`router_css_roots`) is registered with a thunk for its stylesheet entries, and
 * the router hands the components it renders to `componentCssHead()`, which claims them deduped
 * with held-region links. Prod: each root is imported by absolute path (the module instance the
 * router holds) and links the base plus its handoff hrefs. Dev: the compiled CSS is inlined as
 * `path → entries` data with no component import, keyed by both the root-relative and the
 * absolute path (svelte's dev filename metadata carries either), so Kit's dev style collector
 * cannot crawl router trees into other pages.
 */
export async function router_css_module(
	roots: RouterCssRoots,
	opts: {
		root: string;
		lib_dir: string;
		is_dev: boolean;
		read_file: (p: string) => string | null;
		/** how the app compiles a component's CSS: dev compiles it as the build does */
		css?: ComponentCss;
		/** the bundler's resolver, for the dev tree-CSS walk (compiler/fouc-css.ts) */
		resolve?: (spec: string, importer: string) => Promise<string | null>;
		/** `resolve`'s export index */
		exports?: ExportIndex<WalkResolve>;
	}
): Promise<string> {
	const files = router_css_files(roots);
	if (files.length === 0) return 'export {};\n';

	if (opts.is_dev) {
		const assignments: string[] = [];
		for (const abs of files) {
			const entries: Array<{ key: string; css: string }> = [];
			for (const e of await collectFoucCssReachable(abs, {
				resolve: opts.resolve,
				exports: opts.exports,
				root: opts.root,
				libDir: opts.lib_dir,
				readFile: opts.read_file
			})) {
				const e_rel = posix(path.relative(opts.root, e.abs));
				if (e.kind === 'scoped') {
					const source = opts.read_file(e.abs);
					if (source == null) continue;
					const css = await scoped_component_css(e.abs, source, opts.css);
					if (css) entries.push({ key: `rcss-dev:${e_rel}`, css });
				} else {
					if (!CSS_EXT_RE.test(e.abs)) continue;
					const css = opts.read_file(e.abs);
					if (css) entries.push({ key: `rcss-dev:${e_rel}`, css });
				}
			}
			if (!entries.length) continue;
			const abs_key = JSON.stringify(posix(abs));
			const rel = posix(path.relative(opts.root, abs));
			const keys =
				rel.startsWith('..') || path.isAbsolute(rel) ? [abs_key] : [abs_key, JSON.stringify(rel)];
			assignments.push(`m[${keys.join('] = m[')}] = ${JSON.stringify(entries)};`);
		}
		const source = dedent`
			import { register_router_css_paths } from 'ogygia/internal/register';
			const m = {};
			${assignments.join('\n')}
			register_router_css_paths(m);
		`;
		return `${source}\n`;
	}

	const names = [
		...(roots.eager.length > 0 ? ['register_router_css'] : []),
		...(roots.lazy.length > 0 ? ['register_router_css_keys'] : [])
	];
	const lines: string[] = [`import { ${names.join(', ')} } from 'ogygia/internal/register';`];
	// @why `$app/paths` has no `base` on Kit 3, and Kit 2's was page-relative during SSR; Kit's build define is the configured base, root-absolute (test: test/router-css.test.ts › prod: registers each root with a handoff thunk (region_css key + Kit's configured base))
	lines.push(`import { region_css } from 'ogygia:server/region-deps';`);
	lines.push(
		`const base = typeof __SVELTEKIT_PATHS_BASE__ !== 'undefined' ? __SVELTEKIT_PATHS_BASE__ : '';`
	);
	for (let i = 0; i < roots.eager.length; i++) {
		const abs = roots.eager[i];
		const key = router_css_key(opts.root, abs);
		lines.push(`import __OgRcss${i} from ${JSON.stringify(abs)};`);
		lines.push(
			`register_router_css(__OgRcss${i}, () => region_css(${JSON.stringify(key)}).map((h) => ({ key: h, href: base + h })));`
		);
	}
	if (roots.lazy.length > 0)
		lines.push(
			`register_router_css_keys((key) => region_css(key).map((h) => ({ key: h, href: base + h })));`
		);
	return `${lines.join('\n')}\n`;
}
