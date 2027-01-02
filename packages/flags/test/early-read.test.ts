// A read in a handle that runs before ogygia's: what it says, and that it settles nothing for the
// rest of its request.
import { afterEach, expect, test, vi } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import { handle } from '@ogygia/core/server';
import { defineAdapter, defineFlags } from '../src/index.ts';
import { FLAGS_ERRORS } from '../src/messages.ts';

afterEach(() => {
	vi.unstubAllEnvs();
	vi.restoreAllMocks();
});

const vendor = defineAdapter({
	name: 'vendor',
	decide: {
		local: true,
		needs: 'none',
		run: (queries) => Object.fromEntries(queries.map((q) => [q.name, 'bold']))
	}
});

function event_of(): RequestEvent {
	const url = new URL('https://example.com/');
	return {
		request: new Request(url, { headers: { cookie: 'og-vid=browser-early-1' } }),
		url,
		params: {},
		route: { id: '/' },
		locals: {},
		platform: undefined,
		isDataRequest: false,
		isSubRequest: false,
		isRemoteRequest: false,
		cookies: { get: () => undefined, getAll: () => [], set() {}, delete() {}, serialize: () => '' },
		fetch,
		getClientAddress: () => '127.0.0.1',
		setHeaders() {}
	} as unknown as RequestEvent;
}

test('flags_not_wired names both causes: an unlisted owner, and a read before ogygia.handle()', () => {
	const { text, details } = FLAGS_ERRORS.flags_not_wired;
	for (const said of [text({ id: 'main' }), details()]) {
		expect(said).toContain('`flags.owner`');
		expect(said).toMatch(/before `ogygia\.handle\(\)`/);
	}
});

test("a read before ogygia.handle() never decides for the rest of its request: a later read gets the vendor's answer", async () => {
	vi.stubEnv('DEV', false);
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	const flags = defineFlags({ id: 'early', adapters: [vendor] });
	const hero = flags.flag('hero', { control: 100, bold: 0 });
	const ogygia = handle({ vary: { owners: [flags.owner] } });
	const serve = async () => {
		const event = event_of();
		const early = (await flags.read(event, { hero })).hero;
		let late: string | undefined;
		await ogygia({
			event,
			resolve: async () => {
				late = (await flags.read(event, { hero })).hero;
				return new Response('ok');
			}
		});
		return [early, late];
	};
	// (the process's first request: nothing has wired the instance yet, so the early read is the control)
	expect(await serve()).toEqual(['control', 'bold']);
	expect(await serve()).toEqual(['bold', 'bold']);
});
