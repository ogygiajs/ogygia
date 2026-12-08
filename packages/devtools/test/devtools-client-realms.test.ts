import { describe, expect, it } from 'vitest';
import { devtools } from '../src/vite.ts';
import beacon_realm from '../src/client-amondin.ts';
import { check, dead_fields, table } from '@ogygia/machine/testing';
import { DEVTOOLS_SHIPS } from '../src/ships.ts';

const BEACON_HOOKS = [
	'criticalSettled',
	'entryFallback',
	'holeAnswered',
	'holeBatchMissed',
	'holeFailed',
	'navigated',
	'regionFailed',
	'regionHydrated',
	'warning'
];

type Definition = { client?: string; server?: string; build?(b: unknown): void };
const definition_of = (options?: Parameters<typeof devtools>[0]) =>
	(devtools(options)[0] as unknown as Record<symbol, Definition>)[Symbol.for('ogygia.plugin')];
const client_of = (options?: Parameters<typeof devtools>[0]) => definition_of(options).client;

describe("devtools' browser realms", () => {
	it('without the dock the build registers the beacon realm, which subscribes to the beacon hooks alone', () => {
		expect(client_of({ dock: false, profiler: true })).toMatch(/\/client-amondin\.(ts|js)$/);
		expect(Object.keys(beacon_realm.hooks ?? {}).sort()).toEqual(BEACON_HOOKS);
	});

	it('with the dock the build registers the dock realm', () => {
		expect(client_of()).toMatch(/\/client\.(ts|js)$/);
	});

	it('with the dock and the profiler both off nothing ships: no browser realm, no server realm, no build contribution (#2619)', () => {
		const off = definition_of({ dock: false, profiler: false });
		expect(off.client).toBeUndefined();
		expect(off.server).toBeUndefined();
		const asked: string[] = [];
		const b = new Proxy(
			{ dev: false },
			{
				get: (t, k) => (k in t ? t[k as keyof typeof t] : (asked.push(String(k)), () => undefined))
			}
		);
		off.build?.(b);
		expect(asked).toEqual([]);
	});

	it('the profiler alone ships its beacon realm and its server realm', () => {
		const prof = definition_of({ dock: false, profiler: true });
		expect(prof.client).toMatch(/\/client-amondin\.(ts|js)$/);
		expect(prof.server).toMatch(/\/server\.(ts|js)$/);
	});

	it('one table says which halves ship, and with both off it ships nothing', () => {
		check(DEVTOOLS_SHIPS, {
			'both off ships nothing': (r) =>
				!('plan' in r) ||
				r.input.dock ||
				r.input.profiler ||
				(r.plan.client === null && !r.plan.server && !r.plan.events && !r.plan.measure),
			'a browser half needs its server half': (r) =>
				!('plan' in r) || r.plan.client === null || r.plan.server
		});
		expect(dead_fields(DEVTOOLS_SHIPS)).toEqual([]);
		expect(table(DEVTOOLS_SHIPS)).toMatchSnapshot();
	});
});
