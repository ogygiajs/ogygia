// BROWSER-SHIPPED FILE AND CHUNK NAMES AVOID AD-BLOCKER TRIGGER WORDS (#2977). EasyList,
// EasyPrivacy and uBlock's default lists drop requests whose path holds words like `fingerprint`,
// `track` or `beacon`. A dropped client file stops the runtime booting or an island waking, with
// no error the page can tell from a bad deploy. Trigger words are matched as whole tokens of a
// path or template (camelCase and separators split tokens, case-insensitive), so `downloads` never
// matches `ads` and `UploadForm` never matches `adform`:
//
//   analytics, beacon(s), collect, fingerprint(s)/fingerprinting, pixel(s), telemetry,
//   track/tracks/tracker(s)/tracking, ad/ads/advert(s)/advertising/advertisement(s),
//   adserver/adservice(s)/adsystem/adform/adnxs, banner(s), sponsor(ed/s), promo(s),
//   popup, popunder, clicktrack, doubleclick
//
// The first group is the list this repository's own ad-blocker test pins
// (packages/devtools/e2e/devtools.spec.ts) plus `fingerprint` (packages/ogygia/CHANGELOG.md); the
// rest are path tokens the common lists match on, kept to words blockers are known to act on.
//
// Scanned:
//  - client runtime sources: packages/core/src/{runtime,shims}, package client entries
//    (packages/*/src/client*.ts), shipped components (packages/*/src/**/*.svelte), and every source
//    they import by a relative value path (`import type` is ignored). Test-only, server-only,
//    build-only and other dev-only files they do not reach are never scanned;
//  - built client chunk names, statically: a build cannot run here, so the naming sources are read
//    instead — packages/compiler/src/{driver,ctx,vite/index}.ts and
//    packages/compiler/src/region/transform.ts — and every filename template or naming constant
//    they hold (`[name]`, `[hash]`, `.js`, `og-*`, `ogygia`, `immutable/`) is checked. Other chunks
//    take their `[name]` from the source file basename, which the first scan covers.
//
//   node internal/checks/blocked-filenames.ts     name each offending path and exit non-zero
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export const TRIGGER_WORDS: ReadonlySet<string> = new Set([
	'analytics',
	'beacon',
	'beacons',
	'collect',
	'fingerprint',
	'fingerprints',
	'fingerprinting',
	'pixel',
	'pixels',
	'telemetry',
	'track',
	'tracks',
	'tracker',
	'trackers',
	'tracking',
	'ad',
	'ads',
	'advert',
	'adverts',
	'advertising',
	'advertisement',
	'advertisements',
	'adserver',
	'adservice',
	'adservices',
	'adsystem',
	'adform',
	'adnxs',
	'banner',
	'banners',
	'sponsor',
	'sponsored',
	'sponsors',
	'promo',
	'promos',
	'promotions',
	'popup',
	'popunder',
	'clicktrack',
	'doubleclick'
]);

const CAMEL_RE = /([a-z0-9])([A-Z])/g;
const LETTER_DIGIT_RE = /([a-zA-Z])([0-9])/g;
const NON_WORD_RE = /[^a-z0-9]+/;

/** Whole lowercase words of a path, filename or naming template. */
export function name_words(name: string): string[] {
	return name
		.replace(CAMEL_RE, '$1 $2')
		.replace(LETTER_DIGIT_RE, '$1 $2')
		.toLowerCase()
		.split(NON_WORD_RE)
		.filter(Boolean);
}

/** The trigger words a path or naming template holds, once each. */
export function blocked_words_in(name: string): string[] {
	const found = new Set<string>();
	for (const word of name_words(name)) if (TRIGGER_WORDS.has(word)) found.add(word);
	return [...found];
}

const by_code_unit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** `source` without its comments, leaving string and template contents as written. */
function without_comments(source: string): string {
	const parts: string[] = [];
	let i = 0;
	let quote: string | null = null;
	while (i < source.length) {
		const char = source[i]!;
		const next = source[i + 1];
		if (quote) {
			parts.push(char);
			if (char === '\\') {
				parts.push(source[i + 1] ?? '');
				i += 2;
				continue;
			}
			if (char === quote) quote = null;
			i++;
			continue;
		}
		if (char === '/' && next === '/') {
			while (i < source.length && source[i] !== '\n') i++;
			continue;
		}
		if (char === '/' && next === '*') {
			i += 2;
			while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) {
				if (source[i] === '\n') parts.push('\n');
				i++;
			}
			i += 2;
			continue;
		}
		if (char === "'" || char === '"' || char === '`') quote = char;
		parts.push(char);
		i++;
	}
	return parts.join('');
}

const IMPORT_RE =
	/\b(import|export)\s+(type\s+)?(?:[^'";]*?\s+from\s+)?['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;

/** Relative specifiers a source imports for value (`import type` and `typeof import()` excluded). */
function relative_imports(source: string): string[] {
	const out: string[] = [];
	for (const match of source.matchAll(IMPORT_RE)) {
		if (match[2]) continue;
		if (match[4] && /typeof\s+$/.test(source.slice(Math.max(0, match.index - 16), match.index)))
			continue;
		const spec = match[3] ?? match[4];
		if (spec?.startsWith('.')) out.push(spec);
	}
	return out;
}

const EXT_RE = /\.[a-z0-9]+$/i;

/** The tracked source `spec` names relative to `from`, or null when it is not one of ours. */
function resolve_source(from: string, spec: string, tracked: ReadonlySet<string>): string | null {
	const base = path.posix.normalize(path.posix.join(path.posix.dirname(from), spec));
	const candidates = [base];
	if (base.endsWith('.js')) {
		const stem = base.slice(0, -3);
		candidates.push(`${stem}.ts`, `${stem}.svelte.ts`);
	} else if (!EXT_RE.test(base)) {
		candidates.push(
			`${base}.ts`,
			`${base}.js`,
			`${base}.svelte`,
			`${base}.svelte.ts`,
			`${base}/index.ts`,
			`${base}/index.js`,
			`${base}/index.svelte`
		);
	}
	return candidates.find((candidate) => tracked.has(candidate)) ?? null;
}

function tracked_sources(root: string): string[] {
	return execFileSync('git', ['ls-files', '-z', ':(glob)packages/*/src/**'], {
		cwd: root,
		encoding: 'utf8'
	})
		.split('\0')
		.filter((file) => /^packages\/[^/]+\/src\//.test(file));
}

/** Every tracked client source: the seed files and the relative value imports they reach. */
export function client_sources(root: string = ROOT): string[] {
	const files = tracked_sources(root);
	const tracked = new Set(files);
	const seeds = files.filter(
		(file) =>
			file.startsWith('packages/core/src/runtime/') ||
			file.startsWith('packages/core/src/shims/') ||
			/^packages\/[^/]+\/src\/client[^/]*\.ts$/.test(file) ||
			file.endsWith('.svelte')
	);
	const seen = new Set<string>();
	const queue = [...seeds];
	while (queue.length > 0) {
		const file = queue.pop()!;
		if (seen.has(file)) continue;
		seen.add(file);
		const abs = path.join(root, file);
		if (!existsSync(abs)) continue;
		const source = without_comments(readFileSync(abs, 'utf8'));
		for (const spec of relative_imports(source)) {
			const target = resolve_source(file, spec, tracked);
			if (target) queue.push(target);
		}
	}
	return [...seen].sort(by_code_unit);
}

/** The compiler files that name client chunks. */
export const CHUNK_NAMING_SOURCES: readonly string[] = [
	'packages/compiler/src/driver.ts',
	'packages/compiler/src/ctx.ts',
	'packages/compiler/src/region/transform.ts',
	'packages/compiler/src/vite/index.ts'
];

const LITERAL_RE = /(['"`])((?:\\.|(?!\1)[^\\])*)\1/g;
const NAME_LIKE_RE = /\.js\b|\[name\]|\[hash\]|^og-|^ogygia$|\/immutable\//;
const NAMING_CONST_RE =
	/\bconst\s+[A-Z][A-Z0-9_]*(?:_NAME|_PREFIX|_DIR|_SUFFIX)(?:\s*:\s*[^=]+)?\s*=\s*(['"])([^'"]*)\1/g;

/** The filename templates and naming constants a chunk naming source holds. */
function chunk_name_literals(source: string): string[] {
	const code = without_comments(source);
	const out: string[] = [];
	for (const match of code.matchAll(LITERAL_RE)) {
		const value = match[2] ?? '';
		if (NAME_LIKE_RE.test(value)) out.push(value);
	}
	for (const match of code.matchAll(NAMING_CONST_RE)) out.push(match[2] ?? '');
	return out;
}

/** Each offending path with its trigger word(s), as `path: word, word`. */
export function find_blocked_filenames(root: string = ROOT): string[] {
	const findings = new Map<string, Set<string>>();
	const add = (file: string, words: readonly string[]): void => {
		if (words.length === 0) return;
		const set = findings.get(file) ?? new Set<string>();
		for (const word of words) set.add(word);
		findings.set(file, set);
	};
	for (const file of client_sources(root)) add(file, blocked_words_in(file));
	for (const file of CHUNK_NAMING_SOURCES) {
		const abs = path.join(root, file);
		if (!existsSync(abs)) continue;
		for (const literal of chunk_name_literals(readFileSync(abs, 'utf8')))
			add(file, blocked_words_in(literal));
	}
	return [...findings.entries()]
		.sort(([a], [b]) => by_code_unit(a, b))
		.map(([file, words]) => `${file}: ${[...words].sort(by_code_unit).join(', ')}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const found = find_blocked_filenames();
	for (const at of found) {
		console.error(
			`${at}: an ad-blocker trigger word in a browser-shipped filename or chunk name; rename it.`
		);
	}
	if (found.length > 0) process.exit(1);
	console.log('no ad-blocker trigger word in browser-shipped filenames or chunk naming');
}
