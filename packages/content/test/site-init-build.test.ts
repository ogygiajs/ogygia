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

let app = '';
let said = '';
let status: number | null = null;

function write(rel: string, text: string): void {
	const abs = path.join(app, rel);
	fs.mkdirSync(path.dirname(abs), { recursive: true });
	fs.writeFileSync(abs, text);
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

function run(args: string[]): { status: number | null; out: string } {
	const res = spawnSync('node', args, {
		cwd: app,
		env: { ...process.env, OGYGIA_SECRET: SECRET },
		encoding: 'utf8',
		maxBuffer: 256 * 1024 * 1024,
		timeout: BUILD_MS,
		stdio: ['ignore', 'pipe', 'pipe']
	});
	if (res.error) throw new Error(`${args.join(' ')} did not finish: ${res.error.message}`);
	return { status: res.status, out: `${res.stdout}${res.stderr}` };
}

const read = (rel: string) => fs.readFileSync(path.join(app, rel), 'utf8');
const prerendered = (rel: string) => read(path.join('.svelte-kit/output/prerendered/pages', rel));

beforeAll(() => {
	app = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'og-site-init-build-')));
	write(
		'package.json',
		JSON.stringify({
			name: 'fixture',
			type: 'module',
			devDependencies: { '@sveltejs/kit': '^2.70.0', svelte: '^5.0.0', vite: '^8.0.0' }
		})
	);
	write(
		'svelte.config.js',
		`${dedent`
			import adapter from '@sveltejs/adapter-node';
			import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

			const config = {
				preprocess: vitePreprocess(),
				kit: { adapter: adapter() }
			};

			export default config;
		`}\n`
	);
	write(
		'vite.config.ts',
		`${dedent`
			import { sveltekit } from '@sveltejs/kit/vite';
			import { defineConfig } from 'vite';

			export default defineConfig({ plugins: [sveltekit()] });
		`}\n`
	);
	write('tsconfig.json', '{ "extends": "./.svelte-kit/tsconfig.json" }\n');
	write(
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
	link_modules(MODULES, path.join(app, 'node_modules'));
	const init = run([CLI, 'site', 'init', '-y', '--no-install']);
	if (init.status !== 0) throw new Error(`site init failed:\n${init.out}`);
	const built = run(['node_modules/vite/bin/vite.js', 'build']);
	said = built.out;
	status = built.status;
}, BUILD_MS * 2);

afterAll(() => {
	if (app) fs.rmSync(app, { recursive: true, force: true });
});

describe('a site scaffolded by `site init`', () => {
	it('builds with its collection on the server: no content_collection_not_server_only warning', () => {
		expect(status, said.slice(-4000)).toBe(0);
		expect(said).not.toContain('content_collection_not_server_only');
	});

	it('keeps the collection in a .server.ts file and reads it through a .remote.ts file', () => {
		expect(read('src/lib/docs.server.ts')).toMatch(/\bcontent\s*\(/);
		expect(read('src/lib/docs.remote.ts')).toMatch(
			/import \{ remotes \} from '@ogygia\/content\/server';/
		);
		expect(fs.existsSync(path.join(app, 'src/lib/docs.ts'))).toBe(false);
		expect(read('svelte.config.js')).toMatch(/experimental:\s*\{\s*remoteFunctions:\s*true\s*\}/);
	});

	it('renders its pages: the home, a doc with its sidebar, and the doc as raw markdown', () => {
		expect(prerendered('index.html')).toContain('Start reading');
		const doc = prerendered('introduction.html');
		expect(doc).toContain('Welcome to your docs');
		expect(doc).toMatch(/<a [^>]*href="\/getting-started"/);
		expect(read('.svelte-kit/output/prerendered/pages/introduction.md')).toContain(
			'Welcome to your docs'
		);
	});
});
