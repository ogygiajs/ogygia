// `flags_not_wired` (§5.1, §19): a read on an instance no handle lists. Dev throws at the read;
// production says it once per instance and answers the floor.
import { afterEach, expect, test, vi } from 'vitest';
import { defineFlags } from '../src/index.ts';

afterEach(() => {
	vi.unstubAllEnvs();
	vi.restoreAllMocks();
});

test('in production, a read on an instance no handle lists says flags_not_wired once and answers the floor', async () => {
	vi.stubEnv('DEV', false);
	const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
	const flags = defineFlags({ id: 'unwired', adapters: [] });
	const hero = flags.flag('hero', { control: 50, bold: 50 });
	const request = () => ({ request: new Request('https://example.com/') });
	expect((await flags.read(request(), { hero })).hero).toBe('control');
	expect((await flags.read(request(), { hero })).hero).toBe('control');
	expect(
		warn.mock.calls
			.flat()
			.join('\n')
			.match(/flags_not_wired/g)
	).toHaveLength(1);
});

test('in dev, every read on an instance no handle lists throws flags_not_wired', async () => {
	const flags = defineFlags({ id: 'unwired-dev', adapters: [] });
	const hero = flags.flag('hero', { control: 50, bold: 50 });
	const request = () => ({ request: new Request('https://example.com/') });
	await expect(flags.read(request(), { hero })).rejects.toThrow(/flags_not_wired/);
	await expect(flags.read(request(), { hero })).rejects.toThrow(/flags_not_wired/);
});
