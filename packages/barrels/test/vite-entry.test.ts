import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { barrels as moved } from '@ogygia/barrels';
import { barrels } from '@ogygia/barrels/vite';
import { BARRELS_ERRORS, BARRELS_WARNINGS } from '../src/messages.ts';

const TABLES = Object.fromEntries(
	Object.entries({ ...BARRELS_ERRORS, ...BARRELS_WARNINGS }).map(([code, e]) => [
		code,
		{ until: (e as { until?: string }).until }
	])
);

describe('barrels() lives at @ogygia/barrels/vite, like every other plugin package', () => {
	it('the /vite entry gives the plugin: its ogygia definition and its Vite hooks', () => {
		const [def, vite] = barrels();
		expect(def.name).toBe('@ogygia/barrels');
		expect(vite.name).toBe('@ogygia/barrels:report');
	});

	it('an old vite.config that imports it from @ogygia/barrels stops with barrels_import_moved, naming the new import', () => {
		let thrown: unknown;
		try {
			// oxlint-disable-next-line typescript/no-deprecated -- the test calls the tombstone on purpose
			moved();
		} catch (e) {
			thrown = e;
		}
		expect(thrown).toMatchObject({ name: 'OgygiaError', code: 'barrels_import_moved' });
		expect((thrown as Error).message).toContain('@ogygia/barrels/vite');
	});

	it('the root entry keeps only the tombstone, until the release that deletes it', () => {
		const version = (
			JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../package.json'), 'utf8')) as {
				version: string;
			}
		).version;
		const minor = (v: string) => v.split('.').slice(0, 2).map(Number) as [number, number];
		const before = (a: [number, number], b: [number, number]) =>
			a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);
		expect(TABLES.barrels_import_moved?.until).toBe('0.20');
		const due = Object.entries(TABLES)
			.filter(([, e]) => e.until !== undefined && !before(minor(version), minor(e.until)))
			.map(([code]) => code);
		expect(due).toEqual([]);
	});
});
