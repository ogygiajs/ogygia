// The upstream watcher's bump (./upstream-bump.ts): the line under test moves to the newest
// svelte and kit, and every line that pins its own versions stays where it is (#2262).
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { catalog_bumped, highest, peer_dev_entries, stale_resolutions } from './upstream-bump.ts';

const WORKSPACE = `packages:
  - 'packages/*'
catalog:
  # svelte + kit
  svelte: 5.57.3
  '@sveltejs/kit': ^2.70.2
  '@sveltejs/vite-plugin-svelte': ^7.2.0
catalogs:
  peers:
    '@sveltejs/kit': '>=2.70.2 <4'
    svelte: ^5.56.8
  kit3:
    '@sveltejs/kit': 3.0.1
    svelte: 5.57.2
overrides:
  'a>b': ^1.0.0
`;

const LATEST = { svelte: '5.60.0', '@sveltejs/kit': '2.70.4' };

test('an exact svelte pin in the default catalog moves to the newest svelte', () => {
	const out = catalog_bumped(WORKSPACE, LATEST);
	assert.match(
		out,
		/^catalog:\n {2}# svelte \+ kit\n {2}svelte: 5\.60\.0\n {2}'@sveltejs\/kit': 2\.70\.4\n/m
	);
});

test('a named catalog keeps its own versions: the Kit 3 fixtures stay on Kit 3', () => {
	const out = catalog_bumped(WORKSPACE, LATEST);
	assert.match(out, /^ {2}kit3:\n {4}'@sveltejs\/kit': 3\.0\.1\n {4}svelte: 5\.57\.2\n/m);
	assert.match(
		out,
		/^ {2}peers:\n {4}'@sveltejs\/kit': '>=2\.70\.2 <4'\n {4}svelte: \^5\.56\.8\n/m
	);
	assert.equal(
		out.split('\n').filter((line, i) => line !== WORKSPACE.split('\n')[i]).length,
		2,
		'only the two default-catalog lines change'
	);
});

test('a default catalog without the entry is an error, never a quiet no-op', () => {
	const without = WORKSPACE.replace("  '@sveltejs/kit': ^2.70.2\n", '');
	assert.throws(() => catalog_bumped(without, LATEST), /@sveltejs\/kit/);
	assert.throws(() => catalog_bumped('packages: []\n', LATEST), /catalog/);
});

test('the newest version is the highest by semver, whatever order npm lists them in', () => {
	assert.equal(highest(['2.70.4', '2.9.0', '2.70.10', '2.70.9']), '2.70.10');
	assert.equal(highest(['5.60.0']), '5.60.0');
	assert.throws(() => highest([]), /no version/);
});

const project = (
	path: string,
	specs: Record<string, string>,
	resolved: Record<string, string>
): { path: string; specs: Record<string, string>; resolved: Record<string, string> } => ({
	path,
	specs,
	resolved
});

test('a package still on the old svelte or kit after the bump is named', () => {
	const out = stale_resolutions(
		[
			project('apps/docs', { svelte: 'catalog:' }, { svelte: '5.57.3' }),
			project('packages/ogygia', {}, { svelte: '5.57.3', '@sveltejs/kit': '2.70.4' }),
			project('packages/core', { svelte: 'catalog:' }, { svelte: '5.60.0' })
		],
		LATEST
	);
	assert.deepEqual(out, [
		'apps/docs: svelte 5.57.3, not 5.60.0',
		'packages/ogygia: svelte 5.57.3, not 5.60.0'
	]);
});

test('a package that pins svelte or kit through a named catalog keeps its own version', () => {
	const out = stale_resolutions(
		[
			project(
				'packages/image/e2e/app-kit3',
				{ svelte: 'catalog:kit3', '@sveltejs/kit': 'catalog:kit3' },
				{ svelte: '5.57.2', '@sveltejs/kit': '3.0.1' }
			),
			project('internal/repro', { svelte: 'catalog:repro-control' }, { svelte: '5.56.8' })
		],
		LATEST
	);
	assert.deepEqual(out, []);
});

test('a branch whose package only peers on svelte gets a default-catalog dev entry, so the bump reaches it', () => {
	const peer_only = {
		name: 'ogygia',
		peerDependencies: { svelte: 'catalog:peers', '@sveltejs/kit': 'catalog:peers' },
		devDependencies: { '@sveltejs/kit': 'catalog:', typescript: 'catalog:' }
	};
	assert.deepEqual(peer_dev_entries(peer_only), {
		...peer_only,
		devDependencies: { '@sveltejs/kit': 'catalog:', typescript: 'catalog:', svelte: 'catalog:' }
	});
	assert.equal(
		peer_dev_entries({
			peerDependencies: { svelte: '^5' },
			dependencies: { svelte: 'catalog:kit3' }
		}),
		undefined,
		'a package with its own entry keeps it, named catalog or not'
	);
	assert.equal(peer_dev_entries({ name: 'no-peers' }), undefined);
});

test('every workspace package that peers on svelte or kit also builds against the default catalog', () => {
	const missing: string[] = [];
	for (const dir of readdirSync(new URL('../../packages', import.meta.url))) {
		const file = new URL(`../../packages/${dir}/package.json`, import.meta.url);
		if (!existsSync(file)) continue;
		const json: Record<string, Record<string, string> | undefined> = JSON.parse(
			readFileSync(file, 'utf8')
		);
		for (const name of ['svelte', '@sveltejs/kit']) {
			if (!json.peerDependencies?.[name]) continue;
			const own = json.devDependencies?.[name] ?? json.dependencies?.[name];
			if (own !== 'catalog:') missing.push(`packages/${dir}: ${name} ${own ?? '(peer only)'}`);
		}
	}
	assert.deepEqual(missing, []);
});

test('the watcher bumps through the script, from its own copy, on every line', () => {
	const yaml = readFileSync(new URL('../workflows/upstream-watch.yml', import.meta.url), 'utf8');
	assert.doesNotMatch(yaml, /pnpm -r update/, 'pnpm -r update skips exact catalog pins');
	assert.match(
		yaml,
		/node \.watch\/\.github\/scripts\/upstream-bump\.ts "\$\{\{ matrix\.kit_spec \}\}"/
	);
	assert.match(yaml, /sparse-checkout-cone-mode: false/);
});

test('after the install, the watcher fails when a package still resolves the old svelte or kit', () => {
	const yaml = readFileSync(new URL('../workflows/upstream-watch.yml', import.meta.url), 'utf8');
	const bump = yaml.indexOf('upstream-bump.ts "${{ matrix.kit_spec }}"');
	const install = yaml.indexOf('pnpm install --no-frozen-lockfile', bump);
	const verify = yaml.indexOf('node .watch/.github/scripts/upstream-bump.ts --verify', install);
	assert.ok(bump !== -1 && install !== -1 && verify !== -1, 'bump, install, then verify');
});
