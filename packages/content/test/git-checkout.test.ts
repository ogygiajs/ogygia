/**
 * Git loaders against a real repo (a local bare mirror served over file://): each spec gets the
 * checkout its whole spec names (owner, repo, ref, sub), never another loader's (#288).
 */
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { materialize, parse_git_spec, git_glob_patterns } from '../src/macros/git.ts';
import { rewrite_loaders } from '../src/macros/loaders.ts';
import { folder } from '../src/folder.ts';
import { __set_build_cache_root } from '@ogygia/compiler';

const git = (args: string[], cwd: string) =>
	execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] })
		.toString()
		.trim();

function write(file: string, text: string): void {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, text);
}

let tmp: string;
let pr_sha: string;
let base_url: string;
let root: string;

/** The files a spec's glob finds in its checkout (as the rewritten `import.meta.glob` would). */
function found(spec: string): string[] {
	const pattern = git_glob_patterns(parse_git_spec(spec))[0]!;
	const dir = path.join(root, pattern.slice(1, pattern.indexOf('/**')));
	if (!fs.existsSync(dir)) return [];
	return (fs.readdirSync(dir, { recursive: true }) as string[])
		.filter((f) => f.endsWith('.md'))
		.map((f) => f.split(path.sep).join('/'))
		.sort();
}

beforeAll(() => {
	tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'og-git-checkout-'));
	const work = path.join(tmp, 'work');
	fs.mkdirSync(work);
	git(['init', '-q', '-b', 'main'], work);
	git(['config', 'user.email', 'test@example.com'], work);
	git(['config', 'user.name', 'test'], work);
	write(path.join(work, 'docs/intro.md'), '# docs on main');
	write(path.join(work, 'api/ref.md'), '# api on main');
	write(path.join(work, 'site/00-a/+doc.svx'), '# a page of an ogygia docs site');
	write(path.join(work, 'site/00-a/Widget.svelte'), '<p>a colocated component</p>');
	write(path.join(work, 'site/01-b/+doc.svx'), '# another page');
	git(['add', '.'], work);
	git(['commit', '-q', '-m', 'main'], work);
	git(['checkout', '-q', '-b', 'v2'], work);
	write(path.join(work, 'docs/intro.md'), '# docs on v2');
	write(path.join(work, 'docs/new.md'), '# only on v2');
	git(['add', '.'], work);
	git(['commit', '-q', '-m', 'v2'], work);
	git(['checkout', '-q', 'main'], work);
	const mirror = path.join(tmp, 'mirror', 'a', 'b.git');
	fs.mkdirSync(path.dirname(mirror), { recursive: true });
	git(['clone', '-q', '--bare', work, mirror], tmp);
	git(['config', 'uploadpack.allowFilter', 'true'], mirror);
	git(['checkout', '-q', '-b', 'fork-pr'], work);
	write(path.join(work, 'docs/intro.md'), '# docs from a pull request');
	git(['add', '.'], work);
	git(['commit', '-q', '-m', 'pr'], work);
	pr_sha = git(['rev-parse', 'HEAD'], work);
	git(['push', '-q', mirror, 'fork-pr:refs/pull/1/head'], work);
	git(['checkout', '-q', 'main'], work);
	base_url = `file://${path.join(tmp, 'mirror')}`;
	root = path.join(tmp, 'app');
	fs.mkdirSync(root);
	__set_build_cache_root(undefined);
});

afterAll(() => {
	__set_build_cache_root(undefined);
	fs.rmSync(tmp, { recursive: true, force: true });
});

describe('git loaders on one repo', () => {
	it('two loaders with different folders each find their own files', () => {
		materialize(parse_git_spec('a/b:docs'), { root, base_url });
		materialize(parse_git_spec('a/b:api'), { root, base_url });
		expect(found('a/b:docs')).toEqual(['intro.md']);
		expect(found('a/b:api')).toEqual(['ref.md']);
	});

	it('a loader on another ref checks that ref out', () => {
		const main = materialize(parse_git_spec('a/b@main:docs'), { root, base_url });
		const v2 = materialize(parse_git_spec('a/b@v2:docs'), { root, base_url });
		expect(v2.sha).not.toBe(main.sha);
		expect(found('a/b@v2:docs')).toEqual(['intro.md', 'new.md']);
		expect(found('a/b@main:docs')).toEqual(['intro.md']);
		const pattern = git_glob_patterns(parse_git_spec('a/b@v2:docs'))[0]!;
		const dir = path.join(root, pattern.slice(1, pattern.indexOf('/**')));
		expect(fs.readFileSync(path.join(dir, 'intro.md'), 'utf8')).toBe('# docs on v2');
	});

	it('a loader pinned to a commit sha checks that commit out', () => {
		const sha = git(['rev-parse', 'main'], path.join(tmp, 'work'));
		const pinned = materialize(parse_git_spec(`a/b@${sha}:docs`), { root, base_url });
		expect(pinned.sha).toBe(sha);
		expect(found(`a/b@${sha}:docs`)).toEqual(['intro.md']);
	});

	it('a ref that starts with a dash is not a spec', () => {
		expect(() => parse_git_spec('a/b@--upload-pack=x:docs')).toThrow(/spec/);
	});

	it('a path that starts with a dash, or climbs out of the checkout, is not a spec', () => {
		expect(() => parse_git_spec('a/b:--no-cone')).toThrow(/content_git_spec_invalid|spec/);
		expect(() => parse_git_spec('a/b:../..')).toThrow(/content_git_spec_invalid|spec/);
		expect(() => parse_git_spec('a/b:docs/../../x')).toThrow(/content_git_spec_invalid|spec/);
	});

	it('a loader with no path checks out the whole repository', () => {
		materialize(parse_git_spec('a/b'), { root, base_url });
		const pattern = git_glob_patterns(parse_git_spec('a/b'))[0]!;
		const dir = path.join(root, pattern.slice(1, pattern.indexOf('/**')));
		expect(fs.existsSync(path.join(dir, 'docs/intro.md'))).toBe(true);
		expect(fs.existsSync(path.join(dir, 'api/ref.md'))).toBe(true);
	});

	it('a short sha is told to be the full 40-character sha', () => {
		const sha = git(['rev-parse', 'main'], path.join(tmp, 'work')).slice(0, 7);
		expect(() => materialize(parse_git_spec(`a/b@${sha}:api`), { root, base_url })).toThrow(
			/content_git_short_sha/
		);
	});

	it('a path with glob characters is not a spec: the glob and the checkout would read it apart', () => {
		for (const sub of [
			'docs/**',
			'docs/*.md',
			'{a,b}',
			'{..,x}/y',
			'd[0]',
			'a?b',
			'!x',
			'a(b)',
			'a\\b'
		])
			expect(() => parse_git_spec(`a/b:${sub}`), sub).toThrow(/content_git_spec_invalid|spec/);
	});

	it('a hex-named ref that fails for another reason keeps git’s own error', () => {
		const offline = `file://${path.join(tmp, 'no-such-mirror')}`;
		const err = (() => {
			try {
				materialize(parse_git_spec('a/b@deadbeef:api'), { root, base_url: offline });
			} catch (e) {
				return String((e as Error).message);
			}
			return '';
		})();
		expect(err).toMatch(/Command failed: git (fetch|ls-remote)/);
		expect(err).not.toMatch(/content_git_short_sha/);
	});

	it('a ref with a leading + or ^ is not a spec', () => {
		for (const ref of ['+refs/pull/1/head', '+main', '^main'])
			expect(() => parse_git_spec(`a/b@${ref}:docs`), ref).toThrow(/content_git_spec_invalid|spec/);
	});

	it('a bare ref that is no branch or tag of the repo (pull/1/head, remotes/x) is refused', () => {
		for (const ref of ['pull/1/head', 'remotes/x'])
			expect(() => materialize(parse_git_spec(`a/b@${ref}:docs`), { root, base_url }), ref).toThrow(
				/content_git_ref_not_found/
			);
	});

	it('a ref under refs/ that is not a branch or a tag is not a spec', () => {
		expect(() => parse_git_spec('a/b@refs/pull/1/head:docs')).toThrow(
			/content_git_spec_invalid|spec/
		);
		expect(() => parse_git_spec('a/b@refs/remotes/x:docs')).toThrow(
			/content_git_spec_invalid|spec/
		);
		expect(parse_git_spec('a/b@refs/heads/main:docs').ref).toBe('refs/heads/main');
		expect(parse_git_spec('a/b@refs/tags/v1:docs').ref).toBe('refs/tags/v1');
	});

	it('a sha on no branch or tag of the repo (a pull request’s) is refused, and its checkout removed', () => {
		const spec = parse_git_spec(`a/b@${pr_sha}:docs`);
		expect(() => materialize(spec, { root, base_url })).toThrow(/content_git_sha_unreachable/);
		const pattern = git_glob_patterns(spec)[0]!;
		const dir = path.join(root, pattern.slice(1, pattern.indexOf('/**')));
		expect(fs.existsSync(dir)).toBe(false);
	});

	it('a ref the repository does not have is named as no branch or tag of it', () => {
		expect(() => materialize(parse_git_spec('a/b@no-such-branch:api'), { root, base_url })).toThrow(
			/content_git_ref_not_found/
		);
	});

	it('a checkout of +doc.svx pages (00-a, 01-b) yields the entries a and b, as folder() reads them', async () => {
		materialize(parse_git_spec('a/b:site'), { root, base_url });
		const { code } = rewrite_loaders(`import.meta.og.loader.git('a/b:site')`);
		const patterns = [...code.matchAll(/"(\/node_modules\/[^"]*\*[^"]*)"/g)].map((m) => m[1]!);
		expect(patterns.length).toBeGreaterThan(0);
		const map: Record<string, unknown> = {};
		for (const p of patterns)
			for (const f of fs.globSync(p.slice(1), { cwd: root }))
				map[`/${f.split(path.sep).join('/')}`] = { metadata: { title: 'A' } };
		const ids = (await folder(map).refs()).map((r) => r.id).sort();
		expect(ids).toEqual(['a', 'b']);
	});
});
