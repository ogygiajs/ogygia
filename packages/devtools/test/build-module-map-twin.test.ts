import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { build_module_map } from '../src/build/module-map.ts';
import { build_module_map as build_module_map_v1 } from './fixtures/module-map-v1.ts';

const ROOT = '/root';
const REPO = path.resolve(import.meta.dirname, '../../..');

type Module = { id: string; code: string };

/** Real source files as a bundler's modules: their own text, in a stable order. */
function real_modules(dir: string, limit: number): Module[] {
	const out: Module[] = [];
	const walk = (d: string) => {
		for (const e of fs
			.readdirSync(d, { withFileTypes: true })
			.sort((a, b) => (a.name < b.name ? -1 : 1))) {
			if (out.length >= limit) return;
			const p = path.join(d, e.name);
			if (e.isDirectory()) walk(p);
			else if (/\.(ts|js)$/.test(e.name))
				out.push({ id: `${ROOT}/${path.relative(REPO, p)}`, code: fs.readFileSync(p, 'utf8') });
		}
	};
	walk(dir);
	return out;
}

/** A chunk as a bundler without region markers writes it: each module's code with its `import`
 *  lines dropped, a line of glue between modules, in `order`. */
function chunk_of(modules: Module[], order: number[] = modules.map((_, i) => i)): string {
	return order
		.map((i) =>
			modules[i]!.code.split('\n')
				.filter((l) => !l.trim().startsWith('import '))
				.join('\n')
		)
		.join('\n;\n');
}

function bundle_of(modules: Module[], code: string) {
	return {
		'chunks/server.js': {
			type: 'chunk',
			fileName: 'chunks/server.js',
			code,
			modules: Object.fromEntries(modules.map((m) => [m.id, { code: m.code }]))
		}
	};
}

describe('the linear module map against 0.19.2 (#2718)', () => {
	const modules = real_modules(path.join(REPO, 'packages/core/src'), 400);

	it('a bundle of real modules in order maps byte for byte as before', () => {
		const bundle = bundle_of(modules, chunk_of(modules));
		const map = build_module_map(bundle, ROOT);
		expect(JSON.stringify(map.map)).toBe(JSON.stringify(build_module_map_v1(bundle, ROOT)));
		expect(map.left_out).toEqual([]);
		expect(map.map.chunks['chunks/server.js']!.length).toBeGreaterThan(300);
	});

	it('a module written out of order (behind the cursor) is still found, at the same lines as before', () => {
		const order = modules.map((_, i) => i);
		// the 200th module written first: found behind the cursor when its turn comes
		order.splice(200, 1);
		order.unshift(200);
		const bundle = bundle_of(modules, chunk_of(modules, order));
		const map = build_module_map(bundle, ROOT);
		expect(JSON.stringify(map.map)).toBe(JSON.stringify(build_module_map_v1(bundle, ROOT)));
		expect(map.left_out).toEqual([]);
		expect(map.map.chunks['chunks/server.js']![0]![2]).toBe(
			modules[200]!.id.slice(ROOT.length + 1)
		);
	});

	it('past its search budget, a module found nowhere near the cursor is left out, named, never dropped quietly', () => {
		// every module written in reverse: each is behind the cursor, and each look costs the whole chunk
		const many = modules.slice(0, 300);
		const order = many.map((_, i) => many.length - 1 - i);
		const bundle = bundle_of(many, chunk_of(many, order));
		const map = build_module_map(bundle, ROOT);
		expect(map.left_out.length).toBeGreaterThan(0);
		const placed = new Set(map.map.chunks['chunks/server.js']!.map(([, , id]) => id));
		for (const id of map.left_out) expect(placed.has(id)).toBe(false);
		expect(placed.size + map.left_out.length).toBeLessThanOrEqual(many.length);
	});
});
