// The checks dev runs on its own (§7.4, §7.5, §17.4): a rule that reads the clock, a declared metric
// no `track` named, and the split against the committed catalog snapshot at the first members load.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { dedent } from '@ogygia/core/contract';
import { defineFlags } from '../src/index.ts';
import { instance_of } from '../src/instance.ts';
import { flagInventory } from '../src/inventory.ts';
import { testRequest, type CatalogSnapshot } from '../src/testing.ts';
import { flags as flags_plugin } from '../src/vite.ts';

afterEach(() => vi.restoreAllMocks());

function warnings(): () => string {
	const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
	return () => warn.mock.calls.flat().map(String).join('\n');
}

describe('flags_schedule_in_rule (§7.4)', () => {
	test('a rule whose answer changes with the clock says flags_schedule_in_rule once in dev', async () => {
		const said = warnings();
		const flags = defineFlags({ id: 'clock', adapters: [] });
		const end = Date.parse('2030-01-01T00:00Z');
		const sale = flags.flag('sale', (c) => c.now < end);
		for (const browser of ['browser-1', 'browser-2']) {
			const t = testRequest(flags, { browser });
			await flags.read(t.event, { sale });
		}
		expect(said().match(/flags_schedule_in_rule/g)).toHaveLength(1);
	});

	test('a rule that turns on at a date says flags_schedule_in_rule too', async () => {
		const said = warnings();
		const flags = defineFlags({ id: 'clock-on', adapters: [] });
		const start = Date.parse('2020-01-01T00:00Z');
		const sale = flags.flag('sale', (c) => c.now >= start);
		const t = testRequest(flags, { browser: 'browser-1' });
		await flags.read(t.event, { sale });
		expect(said().match(/flags_schedule_in_rule/g)).toHaveLength(1);
	});

	test('a rule that throws at another instant says flags_schedule_in_rule, and the read keeps its answer', async () => {
		const said = warnings();
		const flags = defineFlags({ id: 'clock-throws', adapters: [] });
		const since = Date.parse('2000-01-01T00:00Z');
		const sale = flags.flag('sale', (c) => {
			if (c.now < since) throw new Error('no sale before 2000');
			return true;
		});
		const t = testRequest(flags, { browser: 'browser-1' });
		expect((await flags.read(t.event, { sale })).sale).toBe(true);
		expect(said().match(/flags_schedule_in_rule/g)).toHaveLength(1);
	});

	test('a rule that does not read the clock says nothing', async () => {
		const said = warnings();
		const flags = defineFlags({ id: 'noclock', adapters: [] });
		const vip = flags.flag('vip', (c) => c.url.pathname === '/vip');
		const t = testRequest(flags, { browser: 'browser-1' });
		await flags.read(t.event, { vip });
		expect(said()).not.toMatch(/flags_schedule_in_rule/);
	});
});

describe('flags_metric_untracked (§7.5)', () => {
	test('a declared metric no track named says flags_metric_untracked when the dev session ends', async () => {
		const said = warnings();
		const flags = defineFlags({ id: 'metrics', adapters: [] });
		flags.experiment('checkout', {
			variants: { control: 50, express: 50 },
			metrics: ['purchase', 'signup']
		});
		const t = testRequest(flags, { browser: 'browser-1' });
		await flags.track(t.event, 'purchase');
		expect(said()).not.toMatch(/flags_metric_untracked/);
		instance_of(flags).scope.close();
		expect(said()).toMatch(/flags_metric_untracked[\s\S]*signup/);
		expect(said()).not.toMatch(/"purchase"/);
	});
});

describe('flags_split_moved at the dev server start (§17.4)', () => {
	test('in dev, the first members load compares the declarations with the committed snapshot', async () => {
		const said = warnings();
		const before = defineFlags({ id: 'snap', adapters: [] });
		before.experiment('exp', { variants: { control: 50, a: 25, b: 25 } });
		const snapshot: CatalogSnapshot = { v: 1, instances: { snap: await before.catalog() } };
		const flags = defineFlags({ id: 'snap', adapters: [] });
		const exp = flags.experiment('exp', { variants: { control: 40, a: 35, b: 25 } });
		const t = testRequest(flags, { browser: 'browser-1' });
		// (after the test request, whose handle gives the instance an empty members module)
		instance_of(flags).set_members_loader(async () => ({ modules: {}, snapshot }));
		await flags.read(t.event, { exp });
		expect(said()).toMatch(
			/"exp" moves assigned visitors \(weights changed\)[\s\S]*flags_split_moved/
		);
	});

	test('the flags plugin hands the committed snapshot to the members module in dev, never in a build', () => {
		const root = fs.mkdtempSync(path.join(os.tmpdir(), 'flags-snap-'));
		fs.mkdirSync(path.join(root, 'src', 'routes'), { recursive: true });
		const snapshot: CatalogSnapshot = { v: 1, instances: { main: [] } };
		fs.writeFileSync(path.join(root, 'flags.catalog.json'), JSON.stringify(snapshot));
		const code = (dev: boolean): string => {
			const p = flags_plugin() as unknown as {
				[k: symbol]: { build(b: object): void };
				load(id: string): string | null;
			};
			p[Symbol.for('ogygia.plugin')]!.build({
				root,
				routesDir: path.join(root, 'src', 'routes'),
				dev,
				definers() {},
				views() {}
			});
			return p.load('\0virtual:ogygia/flags-members')!;
		};
		try {
			expect(code(true)).toMatch(/export const snapshot = \{"v":1,"instances":\{"main":\[\]\}\}/);
			expect(code(false)).not.toMatch(/snapshot/);
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});
});

describe('the flags plugin (§2.6, §3.1)', () => {
	test('flags() turns views on, so exposures carry the browser view id', () => {
		let views = false;
		const p = flags_plugin() as unknown as { [k: symbol]: { build(b: object): void } };
		p[Symbol.for('ogygia.plugin')]!.build({
			root: os.tmpdir(),
			routesDir: path.join(os.tmpdir(), 'src', 'routes'),
			dev: false,
			definers() {},
			views() {
				views = true;
			}
		});
		expect(views).toBe(true);
	});
});

type BuiltPlugin = {
	load(id: string): string | null;
	transform(code: string, id: string, opts?: { ssr?: boolean }): { code: string } | null;
};

/** The flags plugin, built for an app at `root`. */
function plugin_for(root: string, dev: boolean): BuiltPlugin {
	const p = flags_plugin() as unknown as BuiltPlugin & {
		[k: symbol]: { build(b: object): void };
	};
	p[Symbol.for('ogygia.plugin')]!.build({
		root,
		routesDir: path.join(root, 'src', 'routes'),
		dev,
		definers() {},
		views() {}
	});
	return p;
}

/** The members module's `load` of the flags plugin built for `root`. */
const members_load = (root: string, dev: boolean) => () =>
	plugin_for(root, dev).load('\0virtual:ogygia/flags-members');

describe('what the flags plugin writes and reads, and its build errors (§4.3, §17.4)', () => {
	let root = '';
	beforeEach(() => void (root = fs.mkdtempSync(path.join(os.tmpdir(), 'flags-files-'))));
	afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

	test('an app with no src folder gets a members module with no modules, and an empty inventory', () => {
		expect(members_load(root, false)()).toMatch(/export const modules = \{\s*\};/);
		vi.spyOn(process, 'cwd').mockReturnValue(root);
		expect(flagInventory()).toEqual([]);
	});

	test('flagInventory reads the modules the plugin found reading members, with their routes', () => {
		fs.mkdirSync(path.join(root, 'src', 'routes', 'shop'), { recursive: true });
		fs.writeFileSync(
			path.join(root, 'src', 'routes', 'shop', '+page.server.ts'),
			'export const load = (e) => flags.read(e, { hero });\n'
		);
		members_load(root, false)();
		vi.spyOn(process, 'cwd').mockReturnValue(root);
		expect(flagInventory()).toEqual([
			{ module: 'src/routes/shop/+page.server.ts', route: '/shop', members: ['hero'] }
		]);
	});

	test('an inventory that is not JSON fails flagInventory with flags_catalog_unreadable, naming the file', () => {
		fs.mkdirSync(path.join(root, 'node_modules', '.ogygia'), { recursive: true });
		const file = path.join(root, 'node_modules', '.ogygia', 'flags-inventory.json');
		fs.writeFileSync(file, '[{');
		vi.spyOn(process, 'cwd').mockReturnValue(root);
		expect(() => flagInventory()).toThrow(/flags_catalog_unreadable/);
		expect(() => flagInventory()).toThrow(file);
	});

	test('a committed catalog snapshot that is not JSON fails the members module in dev with flags_catalog_unreadable, naming the file', () => {
		const file = path.join(root, 'flags.catalog.json');
		fs.writeFileSync(file, '{"v":1,');
		expect(members_load(root, true)).toThrow(/flags_catalog_unreadable/);
		expect(members_load(root, true)).toThrow(file);
		expect(members_load(root, false)()).not.toMatch(/snapshot/);
	});

	test('a catalog snapshot path that cannot be read fails with flags_catalog_unreadable, saying it could not be read', () => {
		const file = path.join(root, 'flags.catalog.json');
		fs.mkdirSync(file);
		expect(members_load(root, true)).toThrow(/flags_catalog_unreadable/);
		expect(members_load(root, true)).toThrow(/could not be read or is not valid JSON \(.*EISDIR/);
	});

	test('an inventory whose JSON is null reads as null, and only a missing inventory reads as empty', () => {
		fs.mkdirSync(path.join(root, 'node_modules', '.ogygia'), { recursive: true });
		fs.writeFileSync(path.join(root, 'node_modules', '.ogygia', 'flags-inventory.json'), 'null');
		vi.spyOn(process, 'cwd').mockReturnValue(root);
		expect(flagInventory()).toBe(null);
	});

	test('a declaring module that awaits a catalog at its top level fails the members module with flags_catalog_in_declaration', () => {
		fs.mkdirSync(path.join(root, 'src', 'lib'), { recursive: true });
		fs.writeFileSync(
			path.join(root, 'src', 'lib', 'flags.ts'),
			`${dedent`
				import { defineFlags } from '@ogygia/flags';
				export const flags = defineFlags({ id: 'a' });
				export const known = await flags.catalog();
			`}\n`
		);
		expect(members_load(root, false)).toThrow(
			/src\/lib\/flags\.ts[\s\S]*flags_catalog_in_declaration/
		);
	});

	test('a prerendered route that reads flags fails its transform with flags_read_while_prerendering', () => {
		const p = plugin_for(root, false);
		const file = path.join(root, 'src', 'routes', '+page.server.ts');
		const code = `${dedent`
			export const prerender = true;
			export const load = (e) => flags.read(e, { hero });
		`}\n`;
		expect(() => p.transform(code, file, { ssr: true })).toThrow(/flags_read_while_prerendering/);
		expect(p.transform(code.replace('= true', '= false'), file, { ssr: true })).toBe(null);
	});
});
