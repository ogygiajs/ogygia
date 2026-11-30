/**
 * Core's two-half subpath imports, read from its package.json `imports`: the leg picks the half,
 * whichever one the resolve conditions found, in the published shape and in ogygia's own checkout.
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { CORE_ROOT, real_posix } from '@ogygia/core/contract';
import { CoreHalves } from '../src/vite/core-halves.ts';

const at = (rel: string) => real_posix(path.join(CORE_ROOT, rel));

describe("core's halves", () => {
	it('every `#` import core declares with a browser and a default file is a pair the leg picks from', () => {
		const pkg = JSON.parse(fs.readFileSync(path.join(CORE_ROOT, 'package.json'), 'utf8')) as {
			imports: Record<string, { browser: string; default: string }>;
		};
		const halves = CoreHalves.read(CORE_ROOT);
		const names = Object.keys(pkg.imports);
		expect(names).toContain('#region-server');
		for (const name of names) {
			const server = at(pkg.imports[name]!.default);
			const browser = at(pkg.imports[name]!.browser);
			expect(browser).not.toBe(server);
			expect(halves.for_leg(server, false), name).toBe(browser);
			expect(halves.for_leg(browser, false), name).toBe(browser);
			expect(halves.for_leg(browser, true), name).toBe(server);
			expect(halves.for_leg(server, true), name).toBe(server);
			const file = name.slice(1);
			expect(halves.for_leg(at(`src/${file}.ts`), false), name).toBe(at(`src/${file}.browser.ts`));
		}
		expect(halves.for_leg(at('dist/index.js'), false)).toBe(at('dist/index.js'));
	});

	it('reads the published shape, conditions at one level, and asks only of `#` imports from inside the package', () => {
		const root = '/pkg';
		const halves = new CoreHalves(root, {
			'#half': {
				types: './dist/half.d.ts',
				browser: './dist/half.b.js',
				default: './dist/half.js'
			},
			'#one': './dist/one.js'
		});
		expect(halves.for_leg('/pkg/dist/half.js', false)).toBe('/pkg/dist/half.b.js');
		expect(halves.for_leg('/pkg/dist/one.js', false)).toBe('/pkg/dist/one.js');
		expect(halves.asks('#half', '/pkg/dist/index.js')).toBe(true);
		expect(halves.asks('#half', '/pkg-other/dist/index.js')).toBe(false);
		expect(halves.asks('#half', undefined)).toBe(false);
		expect(halves.asks('./half.js', '/pkg/dist/index.js')).toBe(false);
		expect(new CoreHalves(root, undefined).for_leg('/pkg/dist/half.js', false)).toBe(
			'/pkg/dist/half.js'
		);
	});
});
