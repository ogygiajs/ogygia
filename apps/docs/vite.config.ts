import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sveltekit } from '@sveltejs/kit/vite';
import { ogygia } from 'ogygia/vite';
import { content } from '@ogygia/content/vite';
import { devtools } from '@ogygia/devtools/vite';
import { cloudflare, image } from '@ogygia/image/vite';
import { diff_markers, inline_markers } from '@ogygia/content/markdown';
import { defineConfig, type Plugin } from 'vite';
import { load_ogygia_themes } from './src/lib/code/shiki-themes.ts';
import { ogygia_names } from './src/lib/code/ogygia-names.ts';
import { remarkPairs } from './src/lib/code/remark-pairs.ts';
import { remarkTables } from './src/lib/code/remark-tables.ts';
import { release_dates } from './src/lib/releases/dates.ts';
import {
	expandApi,
	expandApiCacheKey,
	expandApiDependencies
} from './src/lib/api-ref/expand-api.ts';

// Custom site Shiki themes (forest neutrals + green) — the same ogygia-light / ogygia-dark used by
// the snippets highlighter, so .svx fences match hand-highlighted code.
const themes = await load_ogygia_themes();

// The Releases pages' dates, once at build into `virtual:release-dates`: when npm published each
// version (the registry's `time`, fetched once per package and kept in Vite's cache dir, so dev does
// not fetch again), the release tags' dates when the registry is out of reach (src/lib/releases/dates.ts).
const releaseDates = (): Plugin => {
	const ID = 'virtual:release-dates';
	let cache_dir = '';
	/** The published packages: each with a changelog, not private. */
	const published = (): string[] => {
		const root = fileURLToPath(new URL('../../packages/', import.meta.url));
		const names: string[] = [];
		for (const dir of readdirSync(root)) {
			if (!existsSync(path.join(root, dir, 'CHANGELOG.md'))) continue;
			const pkg = JSON.parse(readFileSync(path.join(root, dir, 'package.json'), 'utf8'));
			if (!pkg.private) names.push(pkg.name);
		}
		return names;
	};
	return {
		name: 'docs-release-dates',
		configResolved: (config) => void (cache_dir = config.cacheDir),
		resolveId: (id) => (id === ID ? `\0${ID}` : null),
		async load(id) {
			if (id !== `\0${ID}`) return null;
			return `export default ${JSON.stringify(await release_dates(published(), cache_dir))};`;
		}
	};
};

// Plugins live here; Kit config (adapter, extensions, preprocess) lives in svelte.config.js — the
// Kit v2 home that `svelte-check` and the editor's Svelte language server read. The content() plugin
// registers its markdown config synchronously here (before sveltekit() loads svelte.config.js), so
// the value-free `extensions()` / `preprocess()` from `@ogygia/content/vite` in svelte.config.js
// resolve to the full markdown pipeline for the build.
export default defineConfig(({ command }) => ({
	server: {
		fs: { allow: [fileURLToPath(new URL('../../packages/', import.meta.url))] }
	},
	optimizeDeps: {
		include: [
			// Reached only from code-split islands (the search palette, the section switcher), so the
			// cold scan misses them: the first page view re-optimized and reloaded mid-load, and a test
			// clicking during it lost its menu.
			'@ogygia/content > @orama/orama',
			'bits-ui',
			'ogygia > @ogygia/core > esm-env',
			'ogygia > @ogygia/core > estree-walker',
			'ogygia > @ogygia/core > magic-string'
		]
	},
	// The site targets modern browsers only (`esnext`).
	build: { target: 'esnext' },
	plugins: [
		releaseDates(),
		ogygia({
			visible: { margin: '120px' },
			presets: {
				demo: { wake: 'visible', margin: '200px' },
				frozenSwr: { render: 'live', wake: 'load' }
			}
		}),
		// The devtools dock (launcher + Lens/Bytes/Wire/Nav/Timeline) and the SSR profiler (UI at
		// /__profiler), both dev only: the site deploys to Cloudflare Workers, which has no
		// node:inspector and no process.cpuUsage for the profiler to record with.
		devtools({ dock: command === 'serve', profiler: command === 'serve' }),
		content({
			markdown: {
				themes: { light: themes.light, dark: themes.dark },
				defaultColor: 'light-dark()',
				wrapperClass: 'code-only',
				// The two diff dialects (line `+++ `/`--- ` prefixes + inline `+++x+++`/`---x---`),
				// dogfooded on the markdown-authoring page.
				// ogygia_names() paints ogygia's own API green; it reads the code the markers leave, so
				// it goes last. cacheSalt re-keys the fence and page caches when its behavior changes.
				code: {
					transformers: [diff_markers(), inline_markers(), ogygia_names()],
					cacheSalt: 'ogygia-names-1'
				},
				// expandApi: `> MODULE: ogygia/…` → the auto-generated API reference, regenerated from
				// the package's own d.ts on every build — cache_key re-keys the doc cache when the
				// d.ts set changes; dependencies lets Vite recompile affected pages in dev.
				remark: [
					{
						enforce: 'pre',
						plugin: expandApi,
						cache_key: expandApiCacheKey,
						dependencies: expandApiDependencies
					},
					{ enforce: 'post', plugin: remarkPairs, cache_key: () => 'pairs-3' },
					{ enforce: 'post', plugin: remarkTables, cache_key: () => 'tables-3' }
				]
			},
			// The /playground sub-app's markdown variant: its collections name this preset on their
			// loader macros. Depth-2 merge means unstated keys INHERIT the docs base above — and the
			// playground must rely on NOTHING of ours (its own shell, its own themes: the whole
			// point of the sub-layout split). So the preset restates EVERY key the base sets —
			// stock Shiki themes, stock defaults, no docs transformers, no changelog remark — making
			// it byte-equivalent to the standalone playground's pipeline (defaults + overrides). A
			// future edit to the docs base above can never reach it.
			presets: {
				playground: {
					markdown: {
						overrides: true,
						themes: { light: 'github-light', dark: 'github-dark' },
						defaultColor: 'light-dark()',
						wrapperClass: 'code-only',
						code: {},
						remark: []
					}
				}
			}
		}),
		// The site's theme switch writes `data-theme` on <html>, so a dark twin follows it.
		image({
			encoder: cloudflare(),
			theme: { dark: ':root[data-theme="dark"]', light: ':root[data-theme="light"]' }
		}),
		sveltekit()
	]
}));
