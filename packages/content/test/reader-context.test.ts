// A page reads links in its own read context too, and what would read silently wrong says so: a read
// context in a remote taken from the remote's URL, a coordinate passed as a read context, a bare id
// with a dot, a git() checkout whose pages the folder names its own way.
import { createRawSnippet } from 'svelte';
import { render } from 'svelte/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as v from 'valibot';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { __set_build_cache_root } from '@ogygia/compiler';
import { region } from '@ogygia/core';
import { content } from '../src/index.ts';
import type { Heading, Source, SourceEntry } from '../src/index.ts';
import { site } from '../src/site/site.ts';
import { dimensions } from '../src/site/dimensions.ts';
import { links } from '../src/site/checks.ts';
import { remotes } from '../src/site/server.ts';
import { folder } from '../src/folder.ts';
import { materialize, parse_git_spec } from '../src/macros/git.ts';
import { rewrite_loaders } from '../src/macros/loaders.ts';
import Link from '../src/site/components/Link.svelte';
import DraftLinkBody from './fixtures/DraftLinkBody.svelte';
import { __set_request_event } from '../../core/test/_stubs/app-server.ts';

type Meta = { headings: Heading[]; links?: Array<{ href: string; text?: string }> };

function fromArray(entries: SourceEntry<Meta>[]): Source<Meta> {
	const map = new Map(entries.map((e) => [e.id, e]));
	return { get: async (id) => map.get(id) ?? null, refs: async () => entries.slice() };
}

const page = (id: string, n: number, data: Record<string, unknown>, extra = {}) =>
	({
		id,
		filePath: `content/docs/0${n}-${id.replace(/\//g, '-')}/+doc.svx`,
		order: [n],
		data,
		meta: { headings: [] },
		...extra
	}) as unknown as SourceEntry<Meta>;

const drafts = (extra = {}) =>
	content({
		loader: fromArray([
			page('install', 0, { title: 'Install' }, extra),
			page('secret', 1, { title: 'Secret', draft: true })
		]),
		schema: v.object({ title: v.string(), draft: v.optional(v.boolean(), false) }),
		filter: (e, ctx) => !e.data.draft || ctx.preview === true
	});

type Cookies = { get(name: string): string | undefined };
const by_cookie = (event: { cookies?: unknown }) =>
	(event.cookies as Cookies | undefined)?.get('preview') ? { preview: true } : {};

afterEach(() => {
	__set_request_event(null);
	vi.restoreAllMocks();
});

describe('a bare prose link reads in the page’s read context', () => {
	it('resolves a page only a preview sees, under the preview', async () => {
		const s = site({ outline: drafts(), base: '/docs' });
		const children = createRawSnippet(() => ({ render: () => '<span>x</span>' }));
		const context = new Map<unknown, unknown>([
			[Symbol.for('ogygia.content.shell'), { site: s, base: '/docs' }],
			[Symbol.for('ogygia.content.reader'), { slug: 'install', ctx: { preview: true } }]
		]);
		const { body } = await render(Link, { props: { href: 'secret', children }, context });
		expect(body.match(/<a href="([^"]*)"/)?.[1]).toBe('/docs/secret');
	});

	it('a body a query page remote bakes for a preview request links to the draft', async () => {
		const s = site({
			outline: drafts({ body: region(DraftLinkBody, {}) }),
			base: '/docs',
			context: by_cookie
		});
		__set_request_event({
			url: new URL('https://x.dev/_app/remote/x'),
			cookies: { get: (n: string) => (n === 'preview' ? '1' : undefined) }
		});
		const view = await remotes(s, { modes: { page: 'query' } }).page('install');
		expect(String(view?.entry.body?.html)).toContain('href="/docs/secret"');
	});
});

describe('a read context a query remote takes from the URL', () => {
	it('a site context that reads a query remote’s URL (its endpoint, not the page) is told so', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const s = site({
			outline: drafts(),
			context: (event) => (event.url.searchParams.has('preview') ? { preview: true } : {})
		});
		__set_request_event({ url: new URL('https://x.dev/_app/remote/x') });
		await remotes(s, { modes: { page: 'query' } }).page('install');
		expect(
			warn.mock.calls.filter((c) => String(c[0]).includes('content_remote_context_url'))
		).toHaveLength(1);
	});
});

describe('a coordinate passed to tree() as a read context', () => {
	it('is told so, once per outline and axis', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const d = dimensions({
			axes: { locale: { values: ['en', 'fr'], default: 'en' } },
			resolve: () => drafts()
		});
		await d.tree('/docs', { locale: 'fr' });
		await d.tree('/docs', { locale: 'fr' });
		expect(
			warn.mock.calls.filter((c) => String(c[0]).includes('content_tree_coordinate_in_context'))
		).toHaveLength(1);
	});
});

describe('links() judges what Link resolves', () => {
	it('a bare id with a dot that names a page is judged, its anchor too', async () => {
		const s = site({
			outline: content({
				loader: fromArray([
					page(
						'guide',
						0,
						{ title: 'Guide' },
						{
							meta: {
								headings: [],
								links: [
									{ href: 'releases/0.17#missing', text: 'notes' },
									{ href: 'releases/0.17', text: 'ok' }
								]
							}
						}
					),
					page('releases/0.17', 1, { title: 'Notes' }, { meta: { headings: [], links: [] } })
				]),
				schema: v.object({ title: v.string() })
			}),
			checks: [links()]
		});
		expect((await s.check()).map((f) => f.message)).toEqual([
			'\'releases/0.17#missing\': missing anchor #missing — link text "notes"'
		]);
	});
});

describe('git() and a folder that names its pages its own way', () => {
	it('a page pattern of the collection picks its files from the checkout', async () => {
		const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'og-git-page-'));
		const run = (args: string[], cwd: string) =>
			execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
		const work = path.join(tmp, 'work');
		fs.mkdirSync(path.join(work, 'flat'), { recursive: true });
		fs.writeFileSync(path.join(work, 'flat/00-intro.svx'), '# intro');
		fs.writeFileSync(path.join(work, 'flat/01-guide.svx'), '# guide');
		fs.writeFileSync(path.join(work, 'flat/README.md'), '# not a page');
		run(['init', '-q', '-b', 'main'], work);
		run(['-c', 'user.email=t@example.com', '-c', 'user.name=t', 'add', '.'], work);
		run(['-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-q', '-m', 'x'], work);
		const mirror = path.join(tmp, 'mirror', 'a', 'b.git');
		fs.mkdirSync(path.dirname(mirror), { recursive: true });
		run(['clone', '-q', '--bare', work, mirror], tmp);
		const root = path.join(tmp, 'app');
		fs.mkdirSync(root);
		try {
			materialize(parse_git_spec('a/b:flat'), {
				root,
				base_url: `file://${path.join(tmp, 'mirror')}`
			});
			const { code } = rewrite_loaders(
				`export const src = import.meta.og.loader.git('a/b:flat', { page: /\\.svx$/ });`
			);
			const expr = code.slice(code.indexOf('export const src = ') + 19).replace(/;\s*$/, '');
			const glob = (patterns: string | string[]) => {
				const out: Record<string, unknown> = {};
				for (const p of [patterns].flat())
					for (const f of fs.globSync(p.slice(1), { cwd: root }))
						out[`/${f.split(path.sep).join('/')}`] = { metadata: { title: 'x' } };
				return out;
			};
			// oxlint-disable-next-line typescript/no-implied-eval -- runs the rewrite's emitted expression as the app's module would, with the glob it names
			const src = new Function(
				'__og_folder',
				'__glob',
				`return ${expr.replace(/import\.meta\.glob\(/g, '__glob(')}`
			)(folder, glob) as Source<unknown>;
			expect((await src.refs()).map((r) => r.id).sort()).toEqual(['guide', 'intro']);
		} finally {
			__set_build_cache_root(undefined);
			fs.rmSync(tmp, { recursive: true, force: true });
		}
	});
});
