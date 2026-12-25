import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { defineFlags } from '../src/index.ts';
import { instance_of, MEMBERS_BOUND_MS, type MembersModule } from '../src/instance.ts';
import { testRequest } from '../src/testing.ts';

beforeEach(() => {
	vi.useFakeTimers({
		toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval']
	});
	vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

type Flags = ReturnType<typeof defineFlags> & {
	flag(n: string, w: Record<string, number>): object;
	catalog(): Promise<readonly { name: string }[]>;
};

function instance(load: () => Promise<MembersModule>): Flags {
	const flags = defineFlags({ id: 'members' } as never) as unknown as Flags;
	void testRequest(flags, {}).end();
	instance_of(flags).set_members_loader(load);
	return flags;
}

test('a declaring module that throws settles the members load, and a read still decides', async () => {
	const flags = instance(async () => ({
		modules: {
			a: async () => {
				flags.flag('a', { control: 1, treat: 1 });
			},
			b: async () => {
				flags.flag('b', { control: 1, treat: 1 });
				await flags.catalog();
			}
		}
	}));
	const z = flags.flag('z', { control: 1, treat: 1 });
	const t = testRequest(flags, { browser: 'browser-1' });
	const d = await flags.decisions(t.event, { z: z as never });
	expect((d.z as { variant: string }).variant).toMatch(/control|treat/);
	expect(await instance_of(flags).members()).toEqual({ state: 'complete' });
	expect((await flags.catalog()).map((i) => i.name).sort()).toEqual(['a', 'b', 'z']);
	await t.end();
});

test('a members module that fails to load is said as flags_adapter_failed, and the load stays incomplete', async () => {
	const flags = instance(async () => {
		throw new Error('the members module did not build');
	});
	expect(await instance_of(flags).members()).toEqual({ state: 'incomplete', pending: [] });
	expect(vi.mocked(console.warn).mock.calls.flat().join(' ')).toMatch(
		/"members module"[\s\S]*flags_adapter_failed/
	);
});

test('a session decides every read under the members load it started, and the next session loads again', async () => {
	let loads = 0;
	const flags = instance(async () => {
		loads++;
		return { modules: { stuck: () => new Promise(() => {}) } };
	});
	const y = flags.flag('y', { control: 1, treat: 1 });
	const z = flags.flag('z', { control: 1, treat: 1 });
	const t = testRequest(flags, { browser: 'browser-1' });
	const first = flags.decisions(t.event, { y: y as never });
	await vi.advanceTimersByTimeAsync(MEMBERS_BOUND_MS);
	await first;
	expect(loads).toBe(1);
	const second = flags.decisions(t.event, { z: z as never });
	await vi.advanceTimersByTimeAsync(MEMBERS_BOUND_MS);
	await second;
	expect(loads).toBe(1);
	await t.end();
	const next = testRequest(flags, { browser: 'browser-1' });
	const later = flags.decisions(next.event, { y: y as never });
	await vi.advanceTimersByTimeAsync(MEMBERS_BOUND_MS);
	await later;
	expect(loads).toBe(2);
	await next.end();
});

test('a session that ends while its members load is out decides its read at once, and the load runs on for the next session', async () => {
	let loads = 0;
	const flags = instance(async () => {
		loads++;
		return { modules: { stuck: () => new Promise(() => {}) } };
	});
	const z = flags.flag('z', { control: 1, treat: 1 });
	const t = testRequest(flags, { browser: 'browser-1' });
	const read = flags.decisions(t.event, { z: z as never });
	await vi.advanceTimersByTimeAsync(0);
	expect(loads).toBe(1);
	await t.end();
	expect((await read).z).toMatchObject({ name: 'z', recomputable: false });
	const next = testRequest(flags, { browser: 'browser-1' });
	const later = flags.decisions(next.event, { z: z as never });
	await vi.advanceTimersByTimeAsync(MEMBERS_BOUND_MS);
	await later;
	expect(loads).toBe(1);
	await next.end();
});

test('an instance closed with its members load kept lets the load go, and a members ask after that settles as incomplete', async () => {
	const flags = instance(async () => ({ modules: {} }));
	expect(await instance_of(flags).members()).toEqual({ state: 'complete' });
	instance_of(flags).scope.close();
	expect(await instance_of(flags).members()).toEqual({ state: 'incomplete', pending: [] });
});

test('a member first declared after the members load completed is flags_member_unbuilt, thrown in dev', async () => {
	const flags = instance(async () => ({
		modules: {
			a: async () => {
				flags.flag('a', { control: 1, treat: 1 });
			}
		}
	}));
	expect(await instance_of(flags).members()).toEqual({ state: 'complete' });
	// (a module the load imported declaring again, as a dev reload does, is not new)
	expect(() => flags.flag('a', { control: 1, treat: 1 })).not.toThrow();
	expect(() => flags.flag('late', { control: 1, treat: 1 })).toThrow(
		/flags_member_unbuilt|members analysis did not find/
	);
	expect((await flags.catalog()).map((i) => i.name)).toEqual(['a']);
});
