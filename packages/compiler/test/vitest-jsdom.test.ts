/**
 * An app's own unit tests under vitest's jsdom environment (the client environment, resolved
 * without the `browser` condition) load a plain module that imports ogygia, through the plugin, and
 * run: core's browser halves come in, never the server's.
 */
import { afterEach, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import { startVitest } from 'vitest/node';
import { dedent } from '@ogygia/core/contract';
import { sveltekit } from '@sveltejs/kit/vite';
import { ogygia } from '../src/vite/index.ts';

vi.setConfig({ testTimeout: 60_000 });

let root = '';
afterEach(() => {
	if (root) fs.rmSync(root, { recursive: true, force: true });
	root = '';
});

function write(rel: string, text: string): void {
	const abs = path.join(root, rel);
	fs.mkdirSync(path.dirname(abs), { recursive: true });
	fs.writeFileSync(abs, text);
}

/** `node_modules/<name>` in the app, linked to this package's own copy. */
function link(name: string): void {
	const dir = fs.realpathSync(fileURLToPath(new URL(`../node_modules/${name}`, import.meta.url)));
	fs.mkdirSync(path.dirname(path.join(root, 'node_modules', name)), { recursive: true });
	fs.symlinkSync(dir, path.join(root, 'node_modules', name), 'dir');
}

it('a jsdom-environment test of a plain module that imports ogygia loads and runs', async () => {
	root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'og-vitest-jsdom-')));
	write('package.json', JSON.stringify({ name: 'app', type: 'module' }));
	for (const name of ['svelte', '@sveltejs/kit', '@ogygia/core', 'jsdom']) link(name);
	write('svelte.config.js', 'export default { kit: {} };\n');
	write(
		'src/app.html',
		'<html><head>%sveltekit.head%</head><body>%sveltekit.body%</body></html>\n'
	);
	write('src/routes/+page.svelte', '<h1>home</h1>\n');
	// (what an app's `prepare` script runs: Kit's generated files, which its server modules import)
	execFileSync(
		process.execPath,
		[path.join(root, 'node_modules/@sveltejs/kit/svelte-kit.js'), 'sync'],
		{
			cwd: root
		}
	);
	write(
		'src/lib/theme.ts',
		dedent`
			import { script } from '@ogygia/core';
			export const theme = () => script(() => document.documentElement.classList.add('dark'));
		`
	);
	write(
		'src/lib/theme.test.ts',
		dedent`
			import { expect, it } from 'vitest';
			import { theme } from './theme.ts';
			it('makes the theme script', () => {
				expect(typeof window).toBe('object');
				expect(theme()).toContain('<script');
			});
		`
	);
	const failures: string[] = [];
	// (Kit reads its config from the working folder)
	const was = process.cwd();
	process.chdir(root);
	const vitest = await startVitest(
		'test',
		[],
		{
			root,
			config: false,
			watch: false,
			environment: 'jsdom',
			include: ['src/**/*.test.ts'],
			reporters: [
				{
					onTestRunEnd(modules, errors) {
						for (const e of errors) failures.push(String((e as Error).message ?? e));
						for (const m of modules) for (const e of m.errors()) failures.push(String(e.message));
					}
				}
			]
		},
		{ logLevel: 'silent', plugins: [ogygia(), sveltekit()] }
	).finally(() => process.chdir(was));
	await vitest.close();
	expect(failures).toEqual([]);
	const files = vitest.state.getFiles();
	expect(files.map((f) => [f.name, f.result?.state])).toEqual([['src/lib/theme.test.ts', 'pass']]);
});
