import { afterAll, expect, test, vi } from 'vitest';
import { resolveConfig } from 'vite';
import { ogygia } from '../src/vite/index.ts';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
	kit_major,
	kit_shared_server,
	other_running_kit,
	resolve_kit_paths,
	running_kit,
	same_folder
} from '../src/kit.ts';

const made: string[] = [];
afterAll(() => {
	for (const d of made) rmSync(d, { recursive: true, force: true });
});
const tmp = () => {
	const d = realpathSync(mkdtempSync(path.join(tmpdir(), 'og-running-kit-')));
	made.push(d);
	return d;
};

/** A Kit copy at `dir` on `version`, with the runtime files ogygia reads. */
const kit_at = (dir: string, version: string) => {
	const runtime = path.join(dir, 'src', 'runtime');
	mkdirSync(path.join(runtime, 'app', 'internal'), { recursive: true });
	writeFileSync(path.join(runtime, 'shared-server.js'), '');
	writeFileSync(path.join(runtime, 'app', 'internal', 'transport.js'), '');
	writeFileSync(
		path.join(dir, 'package.json'),
		JSON.stringify({
			name: '@sveltejs/kit',
			version,
			exports: { './package.json': './package.json' }
		})
	);
	return dir;
};
const app_alias = (kit: string) => ({ find: '$app', replacement: `${kit}/src/runtime/app` });

test("an app whose root resolves Kit 3 but runs a Kit 2 copy is on Kit 2, and its server reads that copy's public env", () => {
	const dir = tmp();
	const root = path.join(dir, 'app');
	kit_at(path.join(root, 'node_modules', '@sveltejs', 'kit'), '3.1.0');
	const running = kit_at(path.join(dir, 'outside', 'node_modules', '@sveltejs', 'kit'), '2.70.0');
	const kit = running_kit(root, [app_alias(running)]);
	expect(kit).toBe(running);
	expect(kit_major(kit)).toBe(2);
	expect(kit_shared_server(kit)?.file).toBe(
		path.join(running, 'src', 'runtime', 'shared-server.js')
	);
});

test("one Kit copy named in Kit's forward-slash spelling and in Node's backslash one on Windows is one folder, not two copies (#2439 review)", () => {
	expect(
		same_folder(
			'C:/app/node_modules/@sveltejs/kit',
			'C:\\app\\node_modules\\@sveltejs\\kit',
			path.win32
		)
	).toBe(true);
	expect(same_folder('C:/app/node_modules/@sveltejs/kit', 'C:\\other\\kit', path.win32)).toBe(
		false
	);
});

test("the root's own Kit named through a link to it is not another running copy (#2439 review)", () => {
	const dir = tmp();
	const root = path.join(dir, 'app');
	const kit = kit_at(path.join(root, 'node_modules', '@sveltejs', 'kit'), '2.70.0');
	const link = path.join(dir, 'kit-link');
	symlinkSync(kit, link, 'dir');
	expect(other_running_kit(root, link)).toBe(null);
	const other = kit_at(path.join(dir, 'outside', 'kit'), '2.70.0');
	expect(other_running_kit(root, other)).toBe(other);
});

test('an app whose root resolves no Kit still reads the Kit that runs', () => {
	const dir = tmp();
	const root = path.join(dir, 'app');
	mkdirSync(root, { recursive: true });
	const running = kit_at(path.join(dir, 'outside', 'kit'), '2.70.0');
	expect(running_kit(root, [app_alias(running)])).toBe(running);
});

test("a Kit 3 app running a second Kit copy fills that copy's transport, not the root's", () => {
	const dir = tmp();
	const root = path.join(dir, 'app');
	kit_at(path.join(root, 'node_modules', '@sveltejs', 'kit'), '3.1.0');
	const running = kit_at(path.join(dir, 'outside', 'kit'), '3.1.0');
	expect(resolve_kit_paths(root, running_kit(root, [app_alias(running)])).kit_transport_init).toBe(
		path.join(running, 'src', 'runtime', 'app', 'internal', 'transport.js')
	);
});

test("a `$app` alias that names no Kit (a test's mocks) is passed over for the Kit's own, or the root's", () => {
	const dir = tmp();
	const root = path.join(dir, 'app');
	const own = kit_at(path.join(root, 'node_modules', '@sveltejs', 'kit'), '2.70.0');
	const mocks = { find: '$app', replacement: path.join(root, 'src', 'mocks', 'app') };
	expect(running_kit(root, [mocks])).toBe(own);
	const running = kit_at(path.join(dir, 'outside', 'kit'), '2.70.0');
	expect(running_kit(root, [mocks, app_alias(running)])).toBe(running);
});

test('with no Kit plugin to name its runtime, the Kit the app root resolves is read', () => {
	const dir = tmp();
	const root = path.join(dir, 'app');
	const own = kit_at(path.join(root, 'node_modules', '@sveltejs', 'kit'), '2.70.0');
	expect(running_kit(root, [])).toBe(own);
	expect(kit_shared_server(own)?.file).toBe(path.join(own, 'src', 'runtime', 'shared-server.js'));
});

test("a `$app` alias shaped like Kit's into a folder that is not a Kit (the app's own src/runtime/app) is passed over for the root's Kit", () => {
	const dir = tmp();
	const root = path.join(dir, 'app');
	const own = kit_at(path.join(root, 'node_modules', '@sveltejs', 'kit'), '2.70.0');
	writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'app', private: true }));
	mkdirSync(path.join(root, 'src', 'runtime', 'app'), { recursive: true });
	expect(running_kit(root, [app_alias(root)])).toBe(own);
});

test("a `$app` alias shaped like Kit's into a folder that is not a Kit is said, naming the folder, not passed over silently", () => {
	const dir = tmp();
	const root = path.join(dir, 'app');
	kit_at(path.join(root, 'node_modules', '@sveltejs', 'kit'), '2.70.0');
	const aliased = path.join(dir, 'node_modules', 'my-kit');
	kit_at(aliased, '2.70.0');
	writeFileSync(
		path.join(aliased, 'package.json'),
		JSON.stringify({ name: 'my-kit', version: '2.70.0' })
	);
	const said: string[] = [];
	running_kit(root, [app_alias(aliased)], (app) => said.push(app));
	expect(said).toEqual([`${aliased}/src/runtime/app`]);
});

test('the not-a-Kit `$app` alias is said once per folder, not on every config resolve (a Kit 2 build resolves twice)', async () => {
	const dir = tmp();
	const root = path.join(dir, 'app');
	kit_at(path.join(root, 'node_modules', '@sveltejs', 'kit'), '2.70.0');
	writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'app', type: 'module' }));
	const aliased = path.join(dir, 'node_modules', 'my-kit');
	kit_at(aliased, '2.70.0');
	writeFileSync(
		path.join(aliased, 'package.json'),
		JSON.stringify({ name: 'my-kit', version: '2.70.0' })
	);
	const said: string[] = [];
	const spy = vi.spyOn(console, 'warn').mockImplementation((...a: unknown[]) => {
		said.push(a.map(String).join(' '));
	});
	try {
		for (let i = 0; i < 2; i++)
			await resolveConfig(
				{
					root,
					configFile: false,
					logLevel: 'silent',
					resolve: { alias: [app_alias(aliased)] },
					plugins: [ogygia()]
				},
				'build'
			);
	} finally {
		spy.mockRestore();
	}
	expect(said.filter((s) => s.includes('kit_app_alias_not_kit'))).toHaveLength(1);
}, 30_000);
