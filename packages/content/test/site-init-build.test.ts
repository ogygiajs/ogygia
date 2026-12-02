import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dedent } from '@ogygia/core/plugin/utils';

const CLI = fileURLToPath(new URL('../../cli/src/cli.ts', import.meta.url));
const MODULES = fileURLToPath(new URL('../e2e/app/node_modules', import.meta.url));
const BUILD_MS = 180_000;
const SECRET = 'site-init-build-secret-0123456789abcdef';
const PRERENDERED = '.svelte-kit/output/prerendered';

const SVELTE_CONFIG_SHAPE: Readonly<Record<string, string>> = {
	'svelte.config.js': `${dedent`
		import adapter from '@sveltejs/adapter-node';
		import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

		const config = {
			preprocess: vitePreprocess(),
			kit: { adapter: adapter() }
		};

		export default config;
	`}\n`,
	'vite.config.ts': `${dedent`
		import { sveltekit } from '@sveltejs/kit/vite';
		import { defineConfig } from 'vite';

		export default defineConfig({ plugins: [sveltekit()] });
	`}\n`
};

const VITE_CONFIG_SHAPE: Readonly<Record<string, string>> = {
	'vite.config.ts': `${dedent`
		import adapter from '@sveltejs/adapter-node';
		import { sveltekit } from '@sveltejs/kit/vite';
		import { defineConfig } from 'vite';

		export default defineConfig({ plugins: [sveltekit({ adapter: adapter() })] });
	`}\n`
};

class ScaffoldedApp {
	dir = '';
	said = '';
	status: number | null = null;

	constructor(
		readonly config: Readonly<Record<string, string>>,
		readonly init_args: readonly string[],
		readonly runs: number
	) {}

	make(): void {
		this.dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'og-site-init-build-')));
		this.write(
			'package.json',
			JSON.stringify({
				name: 'fixture',
				type: 'module',
				devDependencies: { '@sveltejs/kit': '^2.70.0', svelte: '^5.0.0', vite: '^8.0.0' }
			})
		);
		for (const [rel, text] of Object.entries(this.config)) this.write(rel, text);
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
		for (let i = 0; i < this.runs; i++) {
			const init = this.run([CLI, 'site', 'init', ...this.init_args, '-y', '--no-install']);
			if (init.status !== 0) throw new Error(`site init failed:\n${init.out}`);
		}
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

	has(rel: string): boolean {
		return fs.existsSync(path.join(this.dir, rel));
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

function link_modules(from: string, to: string): void {
	fs.mkdirSync(to, { recursive: true });
	for (const name of fs.readdirSync(from)) {
		if (name.startsWith('.')) continue;
		const entry = path.join(from, name);
		if (name.startsWith('@')) link_modules(entry, path.join(to, name));
		else fs.symlinkSync(fs.realpathSync(entry), path.join(to, name));
	}
}

describe('a site scaffolded by `site init` at the root of a svelte.config app', () => {
	const app = new ScaffoldedApp(SVELTE_CONFIG_SHAPE, [], 1);
	beforeAll(() => app.make(), BUILD_MS * 2);
	afterAll(() => app.remove());

	it('builds with its collection on the server: no content_collection_not_server_only warning', () => {
		expect(app.status, app.said.slice(-4000)).toBe(0);
		expect(app.said).not.toContain('content_collection_not_server_only');
	});

	it('keeps the collection in a .server.ts file and reads it through a .remote.ts file', () => {
		expect(app.read('src/lib/docs.server.ts')).toMatch(/\bcontent\s*\(/);
		expect(app.read('src/lib/docs.remote.ts')).toMatch(
			/import \{ remotes \} from '@ogygia\/content\/server';/
		);
		expect(app.has('src/lib/docs.ts')).toBe(false);
		expect(app.read('svelte.config.js')).toMatch(
			/experimental:\s*\{\s*remoteFunctions:\s*true\s*\}/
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

describe('a site scaffolded twice by `site init` under /docs in a vite.config app', () => {
	const app = new ScaffoldedApp(
		VITE_CONFIG_SHAPE,
		['--layout', 'src/routes/docs/+layout.svelte'],
		2
	);
	beforeAll(() => app.make(), BUILD_MS * 2);
	afterAll(() => app.remove());

	it('builds with no warning, its preprocessor wired once', () => {
		expect(app.status, app.said.slice(-4000)).toBe(0);
		expect(app.said).not.toContain('content_collection_not_server_only');
		expect(app.read('vite.config.ts').match(/\.\.\.preprocess\(\)/g)).toHaveLength(1);
	});

	it('links its pages under the mount', () => {
		const doc = app.read(`${PRERENDERED}/pages/docs/introduction.html`);
		expect(doc).toContain('Welcome to your docs');
		expect(doc).toMatch(/<a [^>]*href="\/docs\/getting-started"/);
	});
});
