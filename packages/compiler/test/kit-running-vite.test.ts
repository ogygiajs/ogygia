import { afterAll, expect, test } from 'vitest';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { resolveConfig, type Plugin } from 'vite';
import { ogygia } from '../src/vite/index.ts';

const made: string[] = [];
afterAll(() => {
	for (const d of made) rmSync(d, { recursive: true, force: true });
});

const kit_at = (dir: string, version: string) => {
	mkdirSync(path.join(dir, 'src', 'runtime', 'app'), { recursive: true });
	writeFileSync(path.join(dir, 'src', 'runtime', 'shared-server.js'), '');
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
