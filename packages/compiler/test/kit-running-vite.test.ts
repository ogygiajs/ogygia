import { afterAll, expect, test } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { build, createServer, resolveConfig, type Plugin, type RunnableDevEnvironment } from 'vite';
import { pathToFileURL } from 'node:url';
import { ogygia } from '../src/vite/index.ts';
import { dedent } from '@ogygia/core/contract';

const made: string[] = [];
afterAll(() => {
	for (const d of made) rmSync(d, { recursive: true, force: true });
});

const kit_at = (dir: string, version: string) => {
	mkdirSync(path.join(dir, 'src', 'runtime', 'app'), { recursive: true });
	mkdirSync(path.join(dir, 'src', 'exports', 'node'), { recursive: true });
	writeFileSync(path.join(dir, 'src', 'runtime', 'shared-server.js'), '');
	writeFileSync(
		path.join(dir, 'src', 'runtime', 'control.js'),
		dedent`
			export class HttpError {
				constructor(status) {
					this.status = status;
				}
			}
		`
	);
	writeFileSync(
		path.join(dir, 'src', 'exports', 'index.js'),
		dedent`
			import { HttpError } from '../runtime/control.js';
			export function error(status) {
				throw new HttpError(status);
			}
		`
	);
	writeFileSync(path.join(dir, 'src', 'exports', 'node', 'index.js'), 'export {};\n');
	writeFileSync(
		path.join(dir, 'package.json'),
		JSON.stringify({
			name: '@sveltejs/kit',
			version,
			type: 'module',
			exports: {
				'.': './src/exports/index.js',
				'./node': './src/exports/node/index.js',
				'./package.json': './package.json'
			}
		})
	);
	return dir;
};

/** Kit's setup plugin as far as ogygia reads it: its early config hook adds the `$app` alias. */
const fake_kit = (kit: string): Plugin => ({
	name: 'vite-plugin-sveltekit-setup',
	config: {
		order: 'pre',
		handler: () => ({
			resolve: { alias: [{ find: '$app', replacement: `${kit}/src/runtime/app` }] }
		})
	}
});

test("Vite runs ogygia's Kit read after Kit's own early config adds its $app alias: the running Kit 2 copy's major compiles in", async () => {
	const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'og-kit-vite-')));
	made.push(dir);
	const root = path.join(dir, 'app');
	mkdirSync(path.join(root, 'src', 'routes'), { recursive: true });
	writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'app', private: true }));
	kit_at(path.join(root, 'node_modules', '@sveltejs', 'kit'), '3.1.0');
	const running = kit_at(path.join(dir, 'outside', 'kit'), '2.70.0');
	const plugins = [ogygia(), fake_kit(running)];
	const config = await resolveConfig(
		{ root, configFile: false, logLevel: 'silent', plugins },
		'serve'
	);
	expect(config.define?.__OGYGIA_KIT_MAJOR__).toBe('2');
});

test("an app whose root resolves one Kit copy but runs another sends every bare Kit import to the running copy, its own and ogygia's alike", async () => {
	const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'og-kit-dedupe-')));
	made.push(dir);
	const root = path.join(dir, 'app');
	mkdirSync(path.join(root, 'src', 'routes'), { recursive: true });
	writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'app', private: true }));
	const page = path.join(root, 'src', 'routes', '+page.server.js');
	writeFileSync(page, "import { error } from '@sveltejs/kit';\n");
	kit_at(path.join(root, 'node_modules', '@sveltejs', 'kit'), '3.1.0');
	const running = kit_at(path.join(dir, 'outside', 'node_modules', '@sveltejs', 'kit'), '2.70.0');
	const core = path.join(dir, 'outside', 'node_modules', '@ogygia', 'core', 'x.js');
	mkdirSync(path.dirname(core), { recursive: true });
	writeFileSync(core, "import { error } from '@sveltejs/kit';\n");
	const server = await createServer({
		root,
		configFile: false,
		logLevel: 'silent',
		plugins: [ogygia(), fake_kit(running)],
		server: { middlewareMode: true, ws: false, watch: null }
	});
	try {
		const where = async (spec: string, importer: string) =>
			(await server.environments.ssr.pluginContainer.resolveId(spec, importer))?.id;
		expect({
			app: await where('@sveltejs/kit', page),
			app_node: await where('@sveltejs/kit/node', page),
			core: await where('@sveltejs/kit', core)
		}).toEqual({
			app: path.join(running, 'src', 'exports', 'index.js'),
			app_node: path.join(running, 'src', 'exports', 'node', 'index.js'),
			core: path.join(running, 'src', 'exports', 'index.js')
		});
	} finally {
		await server.close();
	}
});

test('an app that resolves and runs one Kit copy keeps every bare Kit import on it', async () => {
	const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'og-kit-dedupe-one-')));
	made.push(dir);
	const root = path.join(dir, 'app');
	mkdirSync(path.join(root, 'src', 'routes'), { recursive: true });
	writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'app', private: true }));
	const page = path.join(root, 'src', 'routes', '+page.server.js');
	writeFileSync(page, "import { error } from '@sveltejs/kit';\n");
	const kit = kit_at(path.join(root, 'node_modules', '@sveltejs', 'kit'), '2.70.0');
	kit_at(path.join(dir, 'nested', 'node_modules', '@sveltejs', 'kit'), '2.1.0');
	const nested = path.join(dir, 'nested', 'x.js');
	writeFileSync(nested, "import { error } from '@sveltejs/kit';\n");
	const server = await createServer({
		root,
		configFile: false,
		logLevel: 'silent',
		plugins: [ogygia(), fake_kit(kit)],
		server: { middlewareMode: true, ws: false, watch: null }
	});
	try {
		const where = async (spec: string, importer: string) =>
			(await server.environments.ssr.pluginContainer.resolveId(spec, importer))?.id;
		expect({
			app: await where('@sveltejs/kit', page),
			nested: await where('@sveltejs/kit', nested)
		}).toEqual({
			app: path.join(kit, 'src', 'exports', 'index.js'),
			nested: path.join(kit, 'src', 'exports', 'index.js')
		});
	} finally {
		await server.close();
	}
});

test('a running Kit copy outside any node_modules gets the bare Kit imports, and a path only the root copy exports fails to resolve, never reaching the root copy', async () => {
	const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'og-kit-dedupe-vendored-')));
	made.push(dir);
	const root = path.join(dir, 'app');
	mkdirSync(path.join(root, 'src', 'routes'), { recursive: true });
	writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'app', private: true }));
	const page = path.join(root, 'src', 'routes', '+page.server.js');
	writeFileSync(page, "import { error } from '@sveltejs/kit';\n");
	const at_root = kit_at(path.join(root, 'node_modules', '@sveltejs', 'kit'), '3.1.0');
	writeFileSync(path.join(at_root, 'src', 'exports', 'only-root.js'), 'export {};\n');
	const pkg = path.join(at_root, 'package.json');
	const manifest = JSON.parse(readFileSync(pkg, 'utf8')) as { exports: Record<string, string> };
	manifest.exports['./only-root'] = './src/exports/only-root.js';
	writeFileSync(pkg, JSON.stringify(manifest));
	const vendored = kit_at(path.join(dir, 'vendor', 'kit'), '2.70.0');
	const server = await createServer({
		root,
		configFile: false,
		logLevel: 'silent',
		plugins: [ogygia(), fake_kit(vendored)],
		server: { middlewareMode: true, ws: false, watch: null }
	});
	try {
		const where = async (spec: string) =>
			(await server.environments.ssr.pluginContainer.resolveId(spec, page))?.id;
		expect(await where('@sveltejs/kit')).toBe(path.join(vendored, 'src', 'exports', 'index.js'));
		await expect(where('@sveltejs/kit/only-root')).rejects.toThrow(
			/"\.\/only-root" is not exported/
		);
	} finally {
		await server.close();
	}
});

/** An app whose root resolves Kit 3 while Kit 2 runs from outside it, and a server entry that does
 *  what Kit's server does: throws the app's `error()` and checks it with the running Kit's class. */
function two_kit_app(name: string) {
	const dir = realpathSync(mkdtempSync(path.join(tmpdir(), name)));
	made.push(dir);
	const root = path.join(dir, 'app');
	mkdirSync(path.join(root, 'src', 'routes'), { recursive: true });
	writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'app', type: 'module' }));
	kit_at(path.join(root, 'node_modules', '@sveltejs', 'kit'), '3.1.0');
	const running = kit_at(path.join(dir, 'outside', 'node_modules', '@sveltejs', 'kit'), '2.70.0');
	writeFileSync(
		path.join(root, 'src', 'routes', '+page.server.js'),
		dedent`
			import { error } from '@sveltejs/kit';
			export function load() {
				error(404);
			}
		`
	);
	const entry = path.join(root, 'src', 'server-entry.js');
	writeFileSync(
		entry,
		dedent`
			import { HttpError } from ${JSON.stringify(path.join(running, 'src', 'runtime', 'control.js'))};
			import { load } from './routes/+page.server.js';
			export function recognised() {
				try {
					load();
				} catch (e) {
					return e instanceof HttpError;
				}
				return null;
			}
		`
	);
	return { dir, root, running, entry };
}

test("dev SSR: an error() the app throws in a two-Kit setup is the running Kit's class", async () => {
	const { root, running, entry } = two_kit_app('og-kit-ssr-dev-');
	const server = await createServer({
		root,
		configFile: false,
		logLevel: 'silent',
		plugins: [ogygia(), fake_kit(running)],
		server: { middlewareMode: true, ws: false, watch: null }
	});
	try {
		const runner = (server.environments.ssr as RunnableDevEnvironment).runner;
		const mod = (await runner.import(entry)) as { recognised(): boolean | null };
		expect(mod.recognised()).toBe(true);
	} finally {
		await server.close();
	}
});

test("build SSR, run by Node: an error() the app throws in a two-Kit setup is the running Kit's class", async () => {
	const { dir, root, running, entry } = two_kit_app('og-kit-ssr-build-');
	const out = path.join(dir, 'out');
	await build({
		root,
		configFile: false,
		logLevel: 'silent',
		plugins: [ogygia(), fake_kit(running)],
		build: { ssr: entry, outDir: out, write: true, emptyOutDir: true }
	});
	const mod = (await import(pathToFileURL(path.join(out, 'server-entry.js')).href)) as {
		recognised(): boolean | null;
	};
	expect(mod.recognised()).toBe(true);
}, 60_000);
