// The checks dev runs on its own (§7.4, §7.5, §17.4): a rule that reads the clock, a declared metric
// no `track` named, and the split against the committed catalog snapshot at the first members load.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { defineFlags } from '../src/index.ts';
import { instance_of } from '../src/instance.ts';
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
