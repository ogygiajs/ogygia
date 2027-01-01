import type { PreferenceSpec } from '@ogygia/core';
import { fence_meta, type FenceMeta } from 'mdsvex/compile';

/**
 * One code fence, as the pipeline sees it. `raw_meta` is the untouched infostring after the lang.
 * A fence goes through meta parsers (they layer: {@link run_meta}), then variant generators (they
 * race: {@link run_variants}), then mdsvex's highlighter. The parsers and generators are plain
 * values the app passes in; the default meta is `[infostring()]`.
 */
export type Fence = {
	lang: string;
	raw_meta: string;
	meta: Record<string, unknown>;
	source: string;
};

/** Enriches `meta` / rewrites `source`. Parsers LAYER (run in order; later wins on a meta collision). */
export type MetaParser = (fence: Fence) => Fence;

/** One rendered version of a fence: a switcher label, a stable value, and its (re-langed) fence. */
export type Variant = { label: string; value: string; fence: Fence };

/**
 * Turns one authored fence into N labeled variants + the {@link Preference} its switcher binds to, or
 * `null` when the fence isn't this generator's (the race continues). `throw` = "mine and broken" (a
 * named build error). `cache_key` folds an external identity (e.g. the TS version) into the fence cache.
 */
export type VariantGenerator = {
	pref: PreferenceSpec;
	generate: (fence: Fence) => Variant[] | null;
	/** Folds an external identity (e.g. the TS compiler version) into the fence cache key. */
	cache_key?: string;
	/** Optional: heavy deps to load before `generate` is meaningful (the runner awaits it once). */
	ready?: () => Promise<void>;
};

/** The configured fence pipeline (from `markdown({ code })`). */
export type CodePipeline = {
	meta: MetaParser[];
	variants: VariantGenerator[];
};

/** Default pipeline: the infostring meta parser, no variant generators. */
export function default_pipeline(): CodePipeline {
	return { meta: [infostring()], variants: [] };
}

/** Layer every meta parser over a fence, in order. */
export function run_meta(parsers: MetaParser[], fence: Fence): Fence {
	return parsers.reduce((f, p) => p(f), fence);
}

/** Race the variant generators: the FIRST to return a non-null set claims the fence. Returns the
 *  claiming generator (for its `pref`/`cache_key`) + its variants, or null if none claimed. */
export function run_variants(
	generators: VariantGenerator[],
	fence: Fence
): { by: VariantGenerator; variants: Variant[] } | null {
	for (const g of generators) {
		const variants = g.generate(fence);
		if (variants && variants.length) return { by: g, variants };
	}
	return null;
}

export function fence_meta_of(raw_meta: string): FenceMeta {
	return fence_meta(`x ${raw_meta}`);
}

const BOOL_WORD: ReadonlyMap<string, boolean> = new Map([
	['true', true],
	['false', false]
]);

/**
 * The default fence-meta parser: reads CHROME meta from the infostring after the language, split
 * the way mdsvex reads it (`fence_meta`): `key="value"` and `key=value` pairs (`file="app.js"`,
 * `copy=false`, `link=false`), booleans coerced, and the title (`title="app.js"`, `title=app.js`
 * or `[app.js]`) mirrored to `file`, the code chrome's label. The highlight conventions (`{1-3,5}`, `/word/`) are
 * mdsvex's to read.
 */
export function infostring(): MetaParser {
	return (fence) => {
		if (!fence.raw_meta) return fence;
		const read = fence_meta_of(fence.raw_meta);
		const meta = { ...fence.meta };
		for (const [key, value] of read.props) {
			meta[key] = value === true ? true : (BOOL_WORD.get(value) ?? value);
		}
		if (read.title !== undefined) meta.title = read.title;
		if (typeof meta.title === 'string' && meta.title) meta.file ??= meta.title;
		return { ...fence, meta };
	};
}

const SLASH_META =
	/(?:^|\n)[ \t]*(?:\/\/\/|<!---|###)\s*(file|copy|link|title)\s*:\s*(.*?)\s*(?:--->)?(?=\n|$)/g;
const LEADING_LFS_RE = /^\n+/;

/**
 * svelte.dev's magic-comment fence meta: `/// file: App.svelte`, `/// copy: false`, `/// link: false`
 * (also `<!--- file: … --->` for Svelte, `### file: …`). Reads the keys into `meta` and STRIPS the
 * comment lines from `source` so they never render. `file` also sets `meta.file` (filename label).
 */
export function slash_meta(): MetaParser {
	return (fence) => {
		let src = fence.source;
		const meta = { ...fence.meta };
		let m: RegExpExecArray | null;
		SLASH_META.lastIndex = 0;
		let found = false;
		while ((m = SLASH_META.exec(fence.source))) {
			found = true;
			const key = m[1]!;
			const val = m[2]!;
			meta[key] = BOOL_WORD.get(val) ?? val;
		}
		if (found) src = fence.source.replace(SLASH_META, '').replace(LEADING_LFS_RE, '');
		return found ? { ...fence, meta, source: src } : fence;
	};
}
