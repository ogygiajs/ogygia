// A module the server bundle leaves out (an external) holds no code the build can read, so whether its
// region reads the page is answered by its packages: it can reach Kit's page state only when Kit is in
// its dependency closure (#2408).
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ExternalKitReach } from '../src/link/external-kit.ts';

let root = '';
afterEach(() => {
	if (root) fs.rmSync(root, { recursive: true, force: true });
	root = '';
});

function app(packages: Record<string, Record<string, unknown> | string>): string {
	root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'og-external-kit-')));
	for (const [name, pkg] of Object.entries(packages)) {
		const dir = path.join(root, 'node_modules', name);
		fs.mkdirSync(dir, { recursive: true });
		fs.writeFileSync(
			path.join(dir, 'package.json'),
			typeof pkg === 'string' ? pkg : JSON.stringify({ name, ...pkg })
		);
	}
	fs.mkdirSync(path.join(root, 'src'), { recursive: true });
	return path.join(root, 'src', 'Hole.svelte');
}

describe('an external reaches Kit', () => {
	it('when its package declares Kit, as a dependency, a peer or an optional one', () => {
		app({
			'a-dep': { dependencies: { '@sveltejs/kit': '^2' } },
			'a-peer': { peerDependencies: { '@sveltejs/kit': '^2' } },
			'an-optional': { optionalDependencies: { '@sveltejs/kit': '^2' } }
		});
		const reach = new ExternalKitReach(root);
		expect(['a-dep', 'a-peer/deep.js', 'an-optional'].map((s) => reach.reaches(s))).toEqual([
			true,
			true,
			true
		]);
	});

	it('when a package in its dependency closure declares Kit, through a cycle too', () => {
		app({
			'@scope/outer': { dependencies: { middle: '1' } },
			middle: { dependencies: { '@scope/outer': '1', inner: '1' } },
			inner: { peerDependencies: { '@sveltejs/kit': '^2' } }
		});
		const reach = new ExternalKitReach(root);
		expect(reach.reaches('@scope/outer/x.js')).toBe(true);
		expect(reach.reaches('middle')).toBe(true);
	});

	it('when its package cannot be found or read: the build cannot see into it', () => {
		app({ broken: '{"name": "broken", ' });
		const reach = new ExternalKitReach(root);
		expect(reach.reaches('missing')).toBe(true);
		expect(reach.reaches('broken')).toBe(true);
	});

	it('not for a built-in module, Kit itself, or a package with no Kit in its closure (a missing dependency is never loaded)', () => {
		app({
			'@sveltejs/kit': { dependencies: { devalue: '5' } },
			devalue: {},
			plain: { dependencies: { devalue: '5', 'not-installed': '1' } }
		});
		const reach = new ExternalKitReach(root);
		expect(
			['node:fs', 'fs', '@sveltejs/kit', 'plain', '\0virtual'].map((s) => reach.reaches(s))
		).toEqual([false, false, false, false, false]);
	});

	it('an absolute external inside a nested package.json stub is read by the package that holds it', () => {
		app({ dual: { peerDependencies: { '@sveltejs/kit': '^2' } } });
		const esm = path.join(root, 'node_modules', 'dual', 'dist', 'esm');
		fs.mkdirSync(esm, { recursive: true });
		fs.writeFileSync(path.join(esm, 'package.json'), JSON.stringify({ type: 'module' }));
		expect(new ExternalKitReach(root).reaches(path.join(esm, 'index.js'))).toBe(true);
	});

	it('an external $app module other than state reads nothing', () => {
		app({});
		const reach = new ExternalKitReach(root);
		expect(
			['$app/navigation', '$app/environment', '$app/paths'].map((s) => reach.reaches(s))
		).toEqual([false, false, false]);
	});

	it("a bare external is judged by the copy the root resolves, not the importer's nested copy", () => {
		app({
			lib: {},
			'lib/node_modules/x': { name: 'x' },
			x: { dependencies: { '@sveltejs/kit': '^2' } }
		});
		expect(new ExternalKitReach(root).reaches('x')).toBe(true);
	});

	it('a runtime module named by a scheme (cloudflare:, bun:) reads nothing; a file: URL goes by its path', () => {
		app({ peer: { peerDependencies: { '@sveltejs/kit': '^2' } }, plain: {} });
		const reach = new ExternalKitReach(root);
		const url = (name: string) =>
			pathToFileURL(path.join(root, 'node_modules', name, 'index.js')).href;
		expect(
			['cloudflare:workers', 'bun:sqlite', 'deno:x', url('peer'), url('plain')].map((s) =>
				reach.reaches(s)
			)
		).toEqual([false, false, false, true, false]);
	});

	it("an external $app/state or $app/stores reaches Kit's page state", () => {
		app({});
		const reach = new ExternalKitReach(root);
		expect(['$app/state', '$app/stores'].map((s) => reach.reaches(s))).toEqual([true, true]);
	});

	it('an absolute external on a symlinked path is read from the real package, with its pnpm siblings', () => {
		app({
			'.pnpm/a@1/node_modules/a': { name: 'a', dependencies: { b: '1' } },
			'.pnpm/b@1/node_modules/b': { name: 'b', peerDependencies: { '@sveltejs/kit': '^2' } }
		});
		const nm = path.join(root, 'node_modules');
		fs.symlinkSync(
			path.join(nm, '.pnpm/b@1/node_modules/b'),
			path.join(nm, '.pnpm/a@1/node_modules/b'),
			'dir'
		);
		fs.symlinkSync(path.join(nm, '.pnpm/a@1/node_modules/a'), path.join(nm, 'a'), 'dir');
		expect(new ExternalKitReach(root).reaches(path.join(nm, 'a', 'index.js'))).toBe(true);
	});

	it('an external whose own package lists Kit only as a dev dependency reaches Kit', () => {
		app({ built: { devDependencies: { '@sveltejs/kit': '^2' } } });
		expect(new ExternalKitReach(root).reaches('built')).toBe(true);
	});

	it('an absolute external is read by the package that holds it', () => {
		app({
			peer: { peerDependencies: { '@sveltejs/kit': '^2' } },
			plain: {}
		});
		const reach = new ExternalKitReach(root);
		const file = (name: string) => path.join(root, 'node_modules', name, 'index.js');
		expect([reach.reaches(file('peer')), reach.reaches(file('plain'))]).toEqual([true, false]);
	});
});
