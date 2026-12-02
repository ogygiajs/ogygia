/**
 * `import.meta.og.loader.git()` materialization — the Node side of the compiler git loader. A
 * build-time construct (like `import.meta.glob`): the plugin sees the call with a LITERAL spec,
 * materializes a shallow checkout of the repo into a glob-able cache, and (in `./loaders.ts`)
 * rewrites the call to `folder(import.meta.glob('<cache>/…', { eager: true }), <opts>)`. So docs
 * whose bodies COMPILE (markdown/islands) can be sourced straight from another repo — no committed
 * copy, no sync script.
 *
 * The spec is ONE literal string, `owner/repo[@ref][:path]`, so the plugin parses it without touching
 * the (verbatim, forwarded) folder-options object — which may hold regex literals. Node-only.
 */
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { BuildCache, configure_build_cache } from '@ogygia/compiler';
import { OgygiaError } from '../messages/build.ts';

// git's own corners of the shared build cache: resolved shas (kv) + the checkout trees (a dir).
// Persistence location is the cache's concern — git thinks in get/set and a directory, never paths.
const sha_cache = new BuildCache<string>('git');
const content_cache = new BuildCache<never>('content');

/** A parsed git source spec. */
export type GitSpec = { owner: string; repo: string; ref: string; sub: string };

const SPEC_RE = /^([^/\s-][^/\s]*)\/([^@:\s-][^@:\s]*)(?:@([^:\s-][^:\s]*))?(?::(.+))?$/;
const EDGE_SLASHES_G = /^\/+|\/+$/g;
const NON_SLUG_CHARS_G = /[^a-zA-Z0-9.-]/gu;

/** Parse `owner/repo[@ref][:path]` → its parts. Default ref `HEAD`, default sub `''`. Throws on garbage. */
export function parse_git_spec(spec: string): GitSpec {
	const m = SPEC_RE.exec(spec.trim());
	if (!m) throw new OgygiaError('content_git_spec_invalid', { spec });
	const sub = (m[4] ?? '').replace(EDGE_SLASHES_G, '');
	const ref = m[3] ?? 'HEAD';
	if (
		sub.startsWith('-') ||
		GLOB_CHARS_RE.test(sub) ||
		sub.split('/').some((seg) => seg === '..' || seg === '.') ||
		(ref.startsWith('refs/') && !OWN_REFS_RE.test(ref)) ||
		ref.startsWith('+') ||
		ref.startsWith('^')
	)
		throw new OgygiaError('content_git_spec_invalid', { spec });
	return { owner: m[1]!, repo: m[2]!, ref, sub };
}

const SHORT_SHA_RE = /^[0-9a-f]{7,39}$/i;
const FULL_SHA_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i;
const OWN_REFS_RE = /^refs\/(?:heads|tags)\//;
const GLOB_CHARS_RE = /[*?[\]{}!()\\]/;

/** A slug part: plain letters, digits, `.` and `-` stay, every other character is `_<hex>_`, so a
 *  part never holds the `~` that joins them and two different parts never spell one slug. */
const slug_part = (part: string): string =>
	part.replace(NON_SLUG_CHARS_G, (c) => `_${c.codePointAt(0)!.toString(16)}_`);

/** The cache slug of a spec: its whole spec (owner, repo, ref, sub), the inputs a checkout is made
 *  from. Its checkout and its locked sha live under it, so two loaders on one repo with another
 *  branch or folder never share one (#288). */
export function git_slug(s: GitSpec): string {
	return [s.owner, s.repo, s.ref, s.sub].map(slug_part).join('~');
}

/** Absolute checkout dir for a spec — the `content` cache namespace + slug. Throws when the build
 *  cache is unavailable: unlike every derived cache, the checkout IS the corpus — there is nothing
 *  to recompute without it. */
export function git_checkout_dir(s: GitSpec): string {
	const base = content_cache.dir();
	if (!base) {
		throw new OgygiaError('content_git_cache_unavailable', { repo: `${s.owner}/${s.repo}` });
	}
	return path.join(base, git_slug(s));
}

/**
 * The `import.meta.glob` patterns the call rewrites to — ROOT-absolute (`/…`, relative to the Vite
 * project root) so they work regardless of which file holds the call. They take every markdown file
 * (`.md`, `.svx`) and every `+meta.json` sidecar, NOT `**\/*` (that would drag colocated assets in);
 * the collection's own `page` and `meta` patterns then pick its files from them (the glob is
 * ogygia's, so a file they do not name is left out, not an error).
 */
export function git_glob_patterns(s: GitSpec): string[] {
	const base = ['/node_modules/.ogygia/content', git_slug(s), s.sub].filter(Boolean).join('/');
	return [`${base}/**/*.md`, `${base}/**/*.svx`, `${base}/**/+meta.json`];
}
// ── resolved shas: one `git` cache entry per spec slug. Lives WITH the checkouts in the shared
// build cache, so build platforms that cache node_modules keep the pin AND the corpus together — a
// warm CI build fetches nothing. It's cache, not committed intent: absent entry → re-resolve the
// ref. To PIN a build hermetically, put the sha in the spec (`owner/repo@<sha>:path`). ──

export function read_sha(slug: string): string | null {
	return sha_cache.get(slug);
}
export function write_sha(slug: string, sha: string): void {
	sha_cache.set(slug, sha);
}

// ── materialization (git ops) ──

const git = (args: string[], cwd?: string) => {
	return execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] })
		.toString()
		.trim();
};

/**
 * Ensure a shallow, sparse checkout of `spec` exists in the cache, and return its dir + resolved sha.
 * Idempotent: an existing checkout at the locked sha is left alone. `frozen` (CI) refuses to fetch —
 * it errors if the lock's sha isn't already materialized. `base_url` overrides the GitHub origin (a
 * local mirror for tests/offline).
 */
export function materialize(
	spec: GitSpec,
	opts: { root: string; frozen?: boolean; base_url?: string } = { root: process.cwd() }
): { dir: string; sha: string } {
	configure_build_cache(opts.root);
	const dir = git_checkout_dir(spec);
	const slug = git_slug(spec);
	const locked = read_sha(slug);

	const have = fs.existsSync(path.join(dir, '.git'));
	const current = have ? safe(() => git(['rev-parse', 'HEAD'], dir)) : null;

	// Already at the locked sha (or frozen with a good checkout) → done, no network.
	if (locked && current === locked) return { dir, sha: locked };
	if (opts.frozen) {
		if (current) return { dir, sha: current };
		throw new OgygiaError('content_git_frozen_no_checkout', {
			repo: `${spec.owner}/${spec.repo}`
		});
	}

	const url = `${opts.base_url ?? 'https://github.com'}/${spec.owner}/${spec.repo}.git`;
	if (!have) {
		fs.rmSync(dir, { recursive: true, force: true });
		fs.mkdirSync(dir, { recursive: true });
		git(['init', '-q'], dir);
		git(['remote', 'add', '--', 'origin', url], dir);
		if (spec.sub) git(['sparse-checkout', 'init', '--cone'], dir);
	}
	if (FULL_SHA_RE.test(spec.ref) && !on_a_branch_or_tag(dir, spec.ref)) {
		fs.rmSync(dir, { recursive: true, force: true });
		throw new OgygiaError('content_git_sha_unreachable', {
			repo: `${spec.owner}/${spec.repo}`,
			sha: spec.ref
		});
	}
	git(
		[
			'fetch',
			'--depth',
			'1',
			'--filter=blob:none',
			'--end-of-options',
			'origin',
			fetch_ref(dir, spec)
		],
		dir
	);
	if (spec.sub) git(['sparse-checkout', 'set', '--end-of-options', spec.sub], dir);
	git(['checkout', '-q', '--detach', 'FETCH_HEAD'], dir);
	const sha = git(['rev-parse', 'HEAD'], dir);
	write_sha(slug, sha);
	return { dir, sha };
}

/** The full name git() fetches: `HEAD`, a full sha, a `refs/heads/…` or `refs/tags/…` ref, or a bare
 *  name the remote holds as a branch (else a tag). Anything else (a pull request's ref) is refused. */
function fetch_ref(dir: string, spec: GitSpec): string {
	const ref = spec.ref;
	if (ref === 'HEAD' || FULL_SHA_RE.test(ref) || OWN_REFS_RE.test(ref)) return ref;
	const heads = `refs/heads/${ref}`;
	const tags = `refs/tags/${ref}`;
	const listed = git(['ls-remote', '--end-of-options', 'origin', heads, tags], dir)
		.split('\n')
		.map((line) => line.split('\t')[1]);
	if (listed.includes(heads)) return heads;
	if (listed.includes(tags)) return tags;
	const repo = `${spec.owner}/${spec.repo}`;
	if (SHORT_SHA_RE.test(ref)) throw new OgygiaError('content_git_short_sha', { repo, ref });
	throw new OgygiaError('content_git_ref_not_found', { repo, ref });
}

// @why a forge serves any commit of a repository's fork network by sha (a pull request's, a fork's), so a pinned sha must be one the repository's own branches or tags reach (test: test/git-checkout.test.ts › a sha on no branch or tag of the repo (a pull request’s) is refused, and its checkout removed)
function on_a_branch_or_tag(dir: string, sha: string): boolean {
	git(
		[
			'fetch',
			'-q',
			'--filter=tree:0',
			'--no-tags',
			'--prune',
			'--end-of-options',
			'origin',
			'+refs/heads/*:refs/og-check/heads/*',
			'+refs/tags/*:refs/og-check/tags/*'
		],
		dir
	);
	const holders = safe(() =>
		git(['for-each-ref', '--format=%(refname)', '--contains', sha, '--', 'refs/og-check'], dir)
	);
	return !!holders;
}

function safe<T>(fn: () => T): T | null {
	try {
		return fn();
		// oxlint-disable-next-line ogygia/no-silent-failures -- a checkout git cannot read is no checkout: it is cloned again (or frozen throws)
	} catch {
		return null;
	}
}

// The source rewrite (`import.meta.og.loader.git(spec, opts)` → `folder(import.meta.glob(…), opts)`)
// lives in `./loaders.ts`, alongside the other `import.meta.og.loader.*` constructs — it shares the
// one `import.meta.og.*` scanner in `./og-lexer.ts`. This module is now purely: parse a spec,
// name its cache slot, and materialize the checkout.
