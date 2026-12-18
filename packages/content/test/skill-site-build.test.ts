import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dedent } from '@ogygia/core/plugin/utils';

const SKILL = fileURLToPath(new URL('../../../.claude/skills/ogygia/SKILL.md', import.meta.url));
const MODULES = fileURLToPath(new URL('../e2e/app/node_modules', import.meta.url));
const BUILD_MS = 180_000;
const SECRET = 'skill-site-build-secret-0123456789abcdef';
const PRERENDERED = '.svelte-kit/output/prerendered';
const OPEN_RE = /^```[\w-]* file=(\S+)\s*$/;
const CLOSE_RE = /^```\s*$/;

/** The files the docs site needs, by the path the skill writes each to. */
const SITE_FILES: readonly string[] = [
	'vite.config.ts',
	'svelte.config.js',
	'src/hooks.ts',
	'src/hooks.server.ts',
	'src/ogygia.d.ts',
	'src/lib/docs.server.ts',
	'src/lib/docs.remote.ts',
	'src/content/docs/introduction.svx',
	'src/content/docs/getting-started.svx',
	'src/routes/+layout.ts',
	'src/routes/+layout.svelte',
	'src/routes/+page.svelte',
	'src/routes/+error.svelte',
	'src/routes/[...slug]/+page.server.ts',
	'src/routes/[...slug]/+page.svelte',
	'src/routes/[...slug].md/+server.ts',
	'src/routes/search.json/+server.ts',
	'src/routes/sitemap.xml/+server.ts',
	'src/routes/llms.txt/+server.ts',
	'src/routes/search/+page.server.ts',
	'src/routes/search/+page.svelte'
];

/** The files the plain wiring writes for an app without markdown. */
const WIRE_FILES: readonly string[] = [
	'vite.config.ts',
	'svelte.config.js',
	'src/hooks.ts',
	'src/hooks.server.ts',
	'src/ogygia.d.ts'
];

const WIRE_HEADING = '\n## Wire ogygia into an app\n';
const SITE_HEADING = '\n## Scaffold a docs site\n';

/** A file the skill writes, as this repository builds it: on the node adapter, and with the macros
 *  over the packages' source, which an app of this repository reads where an outside app reads
 *  their dist. */
function in_repo(rel: string, text: string): string {
	if (rel === 'svelte.config.js')
		return text.replace("'@sveltejs/adapter-auto'", "'@sveltejs/adapter-node'");
	if (rel !== 'vite.config.ts') return text;
	return `import { package_sources_macros } from '@ogygia/config/macros';\n${text.replace(
		'plugins: [',
		'plugins: [...package_sources_macros(), '
	)}`;
}

/** The skill's "Wire ogygia into an app" section alone. */
function wire_section(skill: string): string {
	const from = skill.indexOf(WIRE_HEADING);
	const to = skill.indexOf(SITE_HEADING);
	if (from === -1 || to < from)
		throw new Error('the skill has no wiring section before its site section');
	return skill.slice(from, to);
}

/** A block as an app without markdown has it: the skill says to leave out `@ogygia/content`'s
 *  lines, which are the lines that name it or use what a block imports from it. */
function without_markdown(text: string): string {
	const names = new Set<string>();
	for (const m of text.matchAll(/^import \{([^}]*)\} from '@ogygia\/content[^']*';$/gm))
		for (const name of m[1]!.split(',')) names.add(name.trim());
	const uses = [...names].map((n) => new RegExp(`\\b${n}\\(`));
	return text
		.split('\n')
		.filter((line) => !line.includes('@ogygia/content') && !uses.some((re) => re.test(line)))
		.join('\n');
}

/** Every code block of the skill tagged ` ```ts file=<path> `, by path; a later block for a path
 *  replaces an earlier one (the docs site section builds on the wiring section). */
function tagged_files(skill: string): Map<string, string> {
	const files = new Map<string, string>();
	let open: { file: string; lines: string[] } | null = null;
	for (const line of skill.split('\n')) {
		if (open) {
			if (CLOSE_RE.test(line)) {
				files.set(open.file, `${open.lines.join('\n')}\n`);
				open = null;
			} else open.lines.push(line);
			continue;
		}
		const file = OPEN_RE.exec(line)?.[1];
		if (file) open = { file, lines: [] };
	}
	if (open) throw new Error(`the skill's block for ${open.file} is never closed`);
	return files;
}

function link_modules(from: string, to: string): void {
	fs.mkdirSync(to, { recursive: true });
	for (const name of fs.readdirSync(from)) {
		if (name.startsWith('.')) continue;
		const entry = path.join(from, name);
		if (name.startsWith('@')) link_modules(entry, path.join(to, name));
		else fs.symlinkSync(fs.realpathSync(entry), path.join(to, name));
	}
}

class SkillApp {
	dir = '';
	said = '';
	status: number | null = null;
	readonly files: Map<string, string>;
	readonly own: Readonly<Record<string, string>>;

	/** `files`: what the skill writes; `own`: the app's own files beside them. */
	constructor(files: Map<string, string>, own: Readonly<Record<string, string>> = {}) {
		this.files = files;
		this.own = own;
	}

	make(): void {
		this.dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'og-skill-site-')));
		this.write(
			'package.json',
			JSON.stringify({
				name: 'fixture',
				type: 'module',
				devDependencies: { '@sveltejs/kit': '^2.70.0', svelte: '^5.0.0', vite: '^8.0.0' }
			})
		);
		this.write('tsconfig.json', '{ "extends": "./.svelte-kit/tsconfig.json" }\n');
		this.write(
			'src/app.html',
			`${dedent`
				<!doctype html>
				<html lang="en">
					<head>
						<meta charset="utf-8" />
						%sveltekit.head%
					</head>
					<body>
						<div style="display: contents">%sveltekit.body%</div>
					</body>
				</html>
			`}\n`
		);
		link_modules(MODULES, path.join(this.dir, 'node_modules'));
		for (const [rel, text] of Object.entries(this.own)) this.write(rel, text);
		for (const [rel, text] of this.files) this.write(rel, in_repo(rel, text));
		const built = this.run(['node_modules/vite/bin/vite.js', 'build']);
		this.said = built.out;
		this.status = built.status;
	}

	remove(): void {
		if (this.dir) fs.rmSync(this.dir, { recursive: true, force: true });
	}

	write(rel: string, text: string): void {
		const abs = path.join(this.dir, rel);
		fs.mkdirSync(path.dirname(abs), { recursive: true });
		fs.writeFileSync(abs, text);
	}

	read(rel: string): string {
		return fs.readFileSync(path.join(this.dir, rel), 'utf8');
	}

	run(args: string[]): { status: number | null; out: string } {
		const res = spawnSync('node', args, {
			cwd: this.dir,
			env: { ...process.env, OGYGIA_SECRET: SECRET },
			encoding: 'utf8',
			maxBuffer: 256 * 1024 * 1024,
			timeout: BUILD_MS,
			stdio: ['ignore', 'pipe', 'pipe']
		});
		if (res.error) throw new Error(`${args.join(' ')} did not finish: ${res.error.message}`);
		return { status: res.status, out: `${res.stdout}${res.stderr}` };
	}
}

describe('an app without markdown, wired from the skill alone', () => {
	const wire = tagged_files(wire_section(fs.readFileSync(SKILL, 'utf8')));
	const app = new SkillApp(new Map([...wire].map(([rel, text]) => [rel, without_markdown(text)])), {
		'src/routes/+page.ts': dedent`
			export const prerender = true;
			export const csr = false;
		`,
		'src/routes/+page.svelte': dedent`
			<script>
				import Counter from './Counter.svelte' with { wake: 'load' };
			</script>

			<h1>Plain app</h1>
			<Counter />
		`,
		'src/routes/Counter.svelte': dedent`
			<script>
				let count = $state(0);
			</script>

			<button onclick={() => count++}>clicked {count}</button>
		`
	});
	beforeAll(() => app.make(), BUILD_MS * 2);
	afterAll(() => app.remove());

	it('names the wiring files, each in a tagged block, and none needs @ogygia/content', () => {
		expect([...app.files.keys()].sort()).toEqual([...WIRE_FILES].sort());
		for (const [rel, text] of app.files) expect(text, rel).not.toContain('@ogygia/content');
		expect(app.files.get('vite.config.ts')).toMatch(/\bogygia\(\)/);
	});

	it('builds', () => {
		expect(app.status, app.said.slice(-4000)).toBe(0);
	});

	it('prerenders a page whose woken component is a region, and ships it its JS', () => {
		const html = app.read(`${PRERENDERED}/pages/index.html`);
		expect(html).toContain('<h1>Plain app</h1>');
		expect(html).toMatch(/<ogygia-region[^>]*>[\s\S]*clicked 0[\s\S]*<\/ogygia-region>/);
		expect(html).toMatch(/<script[^>]* src="[^"]+"/);
	});
});

describe('an app wired and given a docs site from the skill alone', () => {
	const app = new SkillApp(tagged_files(fs.readFileSync(SKILL, 'utf8')));
	beforeAll(() => app.make(), BUILD_MS * 2);
	afterAll(() => app.remove());

	it('names every file the site needs, each in a tagged block', () => {
		expect([...app.files.keys()].sort()).toEqual([...SITE_FILES].sort());
	});

	it('builds with its collection on the server: no content_collection_not_server_only warning', () => {
		expect(app.status, app.said.slice(-4000)).toBe(0);
		expect(app.said).not.toContain('content_collection_not_server_only');
	});

	it('keeps the collection in a .server.ts file and reads it through a .remote.ts file', () => {
		expect(app.read('src/lib/docs.server.ts')).toMatch(/\bcontent\s*\(/);
		expect(app.read('src/lib/docs.remote.ts')).toMatch(
			/import \{ remotes \} from '@ogygia\/content\/server';/
		);
	});

	it('renders its pages: the home, a doc with its sidebar, and the doc as raw markdown', () => {
		expect(app.read(`${PRERENDERED}/pages/index.html`)).toContain('Start reading');
		const doc = app.read(`${PRERENDERED}/pages/introduction.html`);
		expect(doc).toContain('Welcome to your docs');
		expect(doc).toMatch(/<a [^>]*href="\/getting-started"/);
		expect(app.read(`${PRERENDERED}/pages/introduction.md`)).toContain('Welcome to your docs');
	});

	it("writes the sitemap and llms.txt against the site's origin, never the prerender host", () => {
		for (const file of ['sitemap.xml', 'llms.txt']) {
			const text = app.read(`${PRERENDERED}/pages/${file}`);
			expect(text, file).not.toContain('sveltekit-prerender');
			expect(text, file).toContain('https://example.com/introduction');
		}
	});
});
