// Kit 2's page render sends the `public_env` of the Kit that runs `sveltekit()` (its `$app` alias
// names that Kit's runtime folder). A second Kit copy the app root resolves holds another
// `public_env`, which stays `{}`: a region reading it would read an empty env with nothing said.
import { afterAll, expect, test } from 'vitest';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { kit_shared_server } from '../src/kit.ts';

const made: string[] = [];
afterAll(() => {
	for (const d of made) rmSync(d, { recursive: true, force: true });
});

/** A Kit 2 copy at `dir` with its runtime's shared-server module. */
const kit_at = (dir: string) => {
	mkdirSync(path.join(dir, 'src', 'runtime', 'app'), { recursive: true });
	writeFileSync(path.join(dir, 'src', 'runtime', 'shared-server.js'), '');
	writeFileSync(
		path.join(dir, 'package.json'),
		JSON.stringify({
			name: '@sveltejs/kit',
			version: '2.70.0',
			exports: { './package.json': './package.json' }
		})
	);
	return dir;
};

test("a Kit 2 app's server reads the public env of the Kit that runs sveltekit(), not a second copy the app root resolves", () => {
	const tmp = realpathSync(mkdtempSync(path.join(tmpdir(), 'og-two-kits-')));
	made.push(tmp);
	const root = path.join(tmp, 'app');
	kit_at(path.join(root, 'node_modules', '@sveltejs', 'kit'));
	const running = kit_at(path.join(tmp, 'outside', 'node_modules', '@sveltejs', 'kit'));
	const alias = [{ find: '$app', replacement: `${running}/src/runtime/app` }];
	expect(kit_shared_server(root, alias)?.file).toBe(
		path.join(running, 'src', 'runtime', 'shared-server.js')
	);
});

test('with no Kit plugin to name its runtime, the Kit the app root resolves is read', () => {
	const tmp = realpathSync(mkdtempSync(path.join(tmpdir(), 'og-one-kit-')));
	made.push(tmp);
	const root = path.join(tmp, 'app');
	const own = kit_at(path.join(root, 'node_modules', '@sveltejs', 'kit'));
	expect(kit_shared_server(root, [])?.file).toBe(
		path.join(own, 'src', 'runtime', 'shared-server.js')
	);
});
