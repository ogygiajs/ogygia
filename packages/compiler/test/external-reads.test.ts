// A module the server bundle leaves out is never walked, so the build answers whether it reads the
// page from its package and what that package depends on (#2408).
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { external_reads } from '../src/link/external-reads.ts';

let root = '';
afterEach(() => {
	if (root) fs.rmSync(root, { recursive: true, force: true });
	root = '';
});

function app(packages: Record<string, Record<string, unknown> | string>): string {
	root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'og-external-reads-')));
	for (const [dir, pkg] of Object.entries(packages)) {
		fs.mkdirSync(path.join(root, dir), { recursive: true });
		fs.writeFileSync(
			path.join(root, dir, 'package.json'),
			typeof pkg === 'string' ? pkg : JSON.stringify(pkg)
		);
	}
	return root;
}

describe('external_reads', () => {
	it("a builtin and Kit's own $app modules read nothing", () => {
		const reads = external_reads(app({}));
		for (const id of ['node:fs', 'fs', 'path/posix', '$app/state', '$app/navigation'])
			expect(reads(id), id).toBe(false);
	});

	it("a deep import of Kit's page state reads; Kit's other entries do not", () => {
		const reads = external_reads(app({}));
		expect(reads('@sveltejs/kit/src/runtime/app/state/index.js')).toBe(true);
		expect(reads('@sveltejs/kit/src/runtime/app/stores.js')).toBe(true);
		expect(reads('/x/node_modules/@sveltejs/kit/src/runtime/app/state/index.js')).toBe(true);
		expect(reads('@sveltejs/kit')).toBe(false);
		expect(reads('@sveltejs/kit/src/runtime/app/navigation.js')).toBe(false);
	});

	it('a package that depends on Kit, as a dependency, a peer or an optional one, reads', () => {
		const reads = external_reads(
			app({
				'node_modules/a': { dependencies: { '@sveltejs/kit': '*' } },
				'node_modules/@s/b': { peerDependencies: { '@sveltejs/kit': '*' } },
				'node_modules/c': { optionalDependencies: { '@sveltejs/kit': '*' } },
				'node_modules/d': { devDependencies: { '@sveltejs/kit': '*' } }
			})
		);
		expect(reads('a')).toBe(true);
		expect(reads('@s/b/sub/path.js')).toBe(true);
		expect(reads('c')).toBe(true);
		expect(reads('d'), 'a dev dependency is not shipped').toBe(false);
	});

	it('a package reads when a package it depends on, however deep, depends on Kit; a cycle ends', () => {
		const reads = external_reads(
			app({
				'node_modules/top': { dependencies: { mid: '*', loop: '*' } },
				'node_modules/loop': { dependencies: { top: '*' } },
				'node_modules/mid/node_modules/low': {
					dependencies: { '@sveltejs/kit': '*' }
				},
				'node_modules/mid': { dependencies: { low: '*' } },
				'node_modules/plain': { dependencies: { other: '*', plain: '*' } },
				'node_modules/other': { dependencies: {} }
			})
		);
		expect(reads('loop')).toBe(true);
		expect(reads('top')).toBe(true);
		expect(reads('plain')).toBe(false);
		expect(reads('other')).toBe(false);
	});

	it('a dependency that is not installed is not imported, so it reads nothing', () => {
		const reads = external_reads(
			app({ 'node_modules/a': { optionalDependencies: { missing: '*' } } })
		);
		expect(reads('a')).toBe(false);
	});

	it('what it cannot place or read reads: a missing package, a file outside any package, a URL, a broken package.json', () => {
		const reads = external_reads(app({ 'node_modules/broken': '{ not json' }));
		expect(reads('missing')).toBe(true);
		expect(reads('/somewhere/lib/file.js')).toBe(true);
		expect(reads('https://example.com/mod.js')).toBe(true);
		expect(reads('broken')).toBe(true);
	});

	it('a file inside a package answers for its package', () => {
		const dir = app({
			'node_modules/a': { dependencies: { '@sveltejs/kit': '*' } },
			'node_modules/.pnpm/b@1/node_modules/b': { dependencies: {} }
		});
		const reads = external_reads(dir);
		expect(reads(`${dir}/node_modules/a/dist/index.js`)).toBe(true);
		expect(reads(`${dir}/node_modules/.pnpm/b@1/node_modules/b/index.js?x`)).toBe(false);
	});
});
