/**
 * The content half of the v3 config surface (internal/notes/config.md): `content({ markdown, presets })`
 * validates presets at config time and publishes them to the bridge, and the loader macro's `preset`
 * door (literal-only, name-checked, stripped from runtime options, minted as a `?og_preset=`
 * module-variant query).
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { content } from '../src/vite/index.ts';
import { rewrite_loaders, extract_preset } from '../src/macros/loaders.ts';
import { ogygiaPreprocess } from '../src/markdown/index.ts';
import { bridge } from '../src/bridge.ts';

const saved: Partial<typeof bridge> = {};
beforeEach(() => {
	saved.markdownConfig = bridge.markdownConfig;
	saved.contentPresets = bridge.contentPresets;
	saved.scan = bridge.scan;
});
afterEach(() => {
	bridge.markdownConfig = saved.markdownConfig ?? null;
	bridge.contentPresets = saved.contentPresets ?? null;
	bridge.scan = saved.scan ?? null;
});

describe('content presets — config-time validation', () => {
	it('requires the markdown base', () => {
		expect(() => content({ presets: { pg: { markdown: {} } } })).toThrow(/requires `markdown`/);
	});
	it('rejects non-content vocabulary in a preset', () => {
		expect(() => content({ markdown: {}, presets: { pg: { router: {} } as never } })).toThrow(
			/unknown key `router`/
		);
	});
	it('rejects an empty preset and non-identifier names', () => {
		expect(() => content({ markdown: {}, presets: { pg: {} } })).toThrow(/pg is empty/);
		expect(() => content({ markdown: {}, presets: { 'a b': { markdown: {} } } })).toThrow(
			/identifiers/
		);
	});
	it('publishes valid presets to the bridge', () => {
		content({ markdown: {}, presets: { pg: { markdown: { overrides: true } } } });
		expect(bridge.contentPresets).toEqual({ pg: { markdown: { overrides: true } } });
	});
});

describe('loader macro preset door', () => {
	beforeEach(() => {
		bridge.contentPresets = { playground: { markdown: { overrides: true } } };
	});

	it('mints the module-variant query and strips preset from runtime options', () => {
		const { code } = rewrite_loaders(
			`export const g = content({ loader: import.meta.og.loader.folder('../content/guides', { preset: 'playground' }) });`
		);
		expect(code).toContain(`query: { og_preset: "playground" }`);
		expect(code).not.toContain(`preset: 'playground'`); // consumed at compile — never reaches the builder
		// the app's options object is dropped once empty: only the loader's folder-glob mark is left
		expect(code).toMatch(
			/\{ eager: false, query: \{ og_preset: "playground" \} \}\), globalThis\.Object\.assign\(\{ \[globalThis\.Symbol\.for\("ogygia\.content\.folder-glob"\)\]: \{"root":"\.\.\/content\/guides\/"\} \}\)\)/
		);
	});

	it('keeps sibling options intact while stripping preset', () => {
		const { code } = rewrite_loaders(
			`export const b = content({ loader: import.meta.og.loader.folder('../content/blog/**/*.md', { preset: 'playground', page: /\\.md$/ }) });`
		);
		expect(code).toContain('page: /\\.md$/');
		expect(code).toContain(`og_preset: "playground"`);
		expect(code).not.toContain(`preset: 'playground'`);
	});

	it('unknown preset name errors listing the configured names', () => {
		expect(() =>
			rewrite_loaders(
				`export const g = content({ loader: import.meta.og.loader.folder('../d', { preset: 'nope' }) });`
			)
		).toThrow(/unknown content preset 'nope'.*playground/);
	});

	it('non-literal preset is a build error (the macro-argument law)', () => {
		expect(() =>
			rewrite_loaders(
				`const p = 'playground'; export const g = content({ loader: import.meta.og.loader.folder('../d', { preset: p }) });`
			)
		).toThrow(/literal string/);
	});

	it('a `preset` key nested in some other object is not the loader’s own', () => {
		const { preset, args } = extract_preset(`{ convention: { preset: dated() } }`, 'test');
		expect(preset).toBeNull();
		expect(args).toContain('convention');
	});
});

const code_of = (fn: () => unknown): string | undefined => {
	try {
		fn();
	} catch (e) {
		return (e as { code?: string }).code;
	}
};

describe('the config seal table: content half', () => {
	beforeEach(() => {
		bridge.contentPresets = { alpha: { markdown: {} }, beta: { markdown: {} } };
	});

	it('use site names an unknown preset → build-voice error listing that subsystem’s preset names', () => {
		expect(
			code_of(() =>
				rewrite_loaders(
					`export const g = content({ loader: import.meta.og.loader.folder('../d', { preset: 'nope' }) });`
				)
			)
		).toBe('content_preset_unknown');
		expect(() =>
			rewrite_loaders(
				`export const g = content({ loader: import.meta.og.loader.folder('../d', { preset: 'nope' }) });`
			)
		).toThrow(/unknown content preset 'nope'\. Configured: alpha, beta\./);
	});

	it('unknown key in any bag → config-load error, each vocabulary closed', () => {
		expect(
			code_of(() => content({ markdown: {}, presets: { pg: { router: {} } as never } }))
		).toBe('content_preset_unknown_key');
		expect(code_of(() => ogygiaPreprocess({ heading_ids: true } as never))).toBe(
			'content_markdown_option_unknown'
		);
	});

	it('dynamic preset name → error: literal only, the macro-argument law', () => {
		expect(
			code_of(() =>
				rewrite_loaders(
					`const p = 'alpha'; export const g = content({ loader: import.meta.og.loader.folder('../d', { preset: p }) });`
				)
			)
		).toBe('content_preset_not_literal');
	});

	it('one file globbed by two collections carrying different presets → NOT an error, each gets its own module variant', () => {
		const { code } = rewrite_loaders(
			`export const a = content({ loader: import.meta.og.loader.folder('../docs', { preset: 'alpha' }) });\nexport const b = content({ loader: import.meta.og.loader.folder('../docs', { preset: 'beta' }) });`
		);
		expect(code).toContain('query: { og_preset: "alpha" }');
		expect(code).toContain('query: { og_preset: "beta" }');
		expect(code.match(/: "alpha"|: "beta"/g)).toHaveLength(2);
	});

	it('empty preset → config-load error', () => {
		expect(
			code_of(() => content({ markdown: {}, presets: { pg: {} } }))
		).toBe('content_preset_empty');
	});
});
