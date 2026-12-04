// A module the server bundle leaves out (an external) holds no code the build can read, so whether its
// region reads the page is answered by its packages: it can reach Kit's page state only when Kit is in
// its dependency closure (#2408).
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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
		const importer = app({
			'a-dep': { dependencies: { '@sveltejs/kit': '^2' } },
			'a-peer': { peerDependencies: { '@sveltejs/kit': '^2' } },
			'an-optional': { optionalDependencies: { '@sveltejs/kit': '^2' } }
		});
		const reach = new ExternalKitReach(root);
		expect(
			['a-dep', 'a-peer/deep.js', 'an-optional'].map((s) => reach.reaches(s, importer))
		).toEqual([true, true, true]);
	});

	it('when a package in its dependency closure declares Kit, through a cycle too', () => {
		const importer = app({
			'@scope/outer': { dependencies: { middle: '1' } },
			middle: { dependencies: { '@scope/outer': '1', inner: '1' } },
			inner: { peerDependencies: { '@sveltejs/kit': '^2' } }
		});
		const reach = new ExternalKitReach(root);
		expect(reach.reaches('@scope/outer/x.js', importer)).toBe(true);
		expect(reach.reaches('middle', importer)).toBe(true);
	});

	it('when its package cannot be found or read: the build cannot see into it', () => {
		const importer = app({ broken: '{"name": "broken", ' });
		const reach = new ExternalKitReach(root);
		expect(reach.reaches('missing', importer)).toBe(true);
		expect(reach.reaches('broken', importer)).toBe(true);
	});

	it('not for a built-in module, Kit itself, or a package with no Kit in its closure (a missing dependency is never loaded)', () => {
		const importer = app({
			'@sveltejs/kit': { dependencies: { devalue: '5' } },
			devalue: {},
			plain: { dependencies: { devalue: '5', 'not-installed': '1' } }
		});
		const reach = new ExternalKitReach(root);
		expect(
			['node:fs', 'fs', '@sveltejs/kit', 'plain', '\0virtual'].map((s) =>
				reach.reaches(s, importer)
			)
		).toEqual([false, false, false, false, false]);
	});

	it('an absolute external inside a nested package.json stub is read by the package that holds it', () => {
		const importer = app({ dual: { peerDependencies: { '@sveltejs/kit': '^2' } } });
		const esm = path.join(root, 'node_modules', 'dual', 'dist', 'esm');
		fs.mkdirSync(esm, { recursive: true });
		fs.writeFileSync(path.join(esm, 'package.json'), JSON.stringify({ type: 'module' }));
		expect(new ExternalKitReach(root).reaches(path.join(esm, 'index.js'), importer)).toBe(true);
	});

	it('an external $app module other than state reads nothing', () => {
		const importer = app({});
		const reach = new ExternalKitReach(root);
		expect(
			['$app/navigation', '$app/environment', '$app/paths'].map((s) => reach.reaches(s, importer))
		).toEqual([false, false, false]);
	});

	it("a bare external is judged by the copy the root resolves, not the importer's nested copy", () => {
		app({
			lib: {},
			'lib/node_modules/x': { name: 'x' },
			x: { dependencies: { '@sveltejs/kit': '^2' } }
		});
		const importer = path.join(root, 'node_modules', 'lib', 'index.js');
		expect(new ExternalKitReach(root).reaches('x', importer)).toBe(true);
	});

	it('an absolute external is read by the package that holds it', () => {
		const importer = app({
			peer: { peerDependencies: { '@sveltejs/kit': '^2' } },
			plain: {}
		});
		const reach = new ExternalKitReach(root);
		const file = (name: string) => path.join(root, 'node_modules', name, 'index.js');
		expect([reach.reaches(file('peer'), importer), reach.reaches(file('plain'), importer)]).toEqual(
			[true, false]
		);
	});
});
