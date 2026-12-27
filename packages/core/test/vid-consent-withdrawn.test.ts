// A browser id needs the consent `vid.requires` names for as long as it is used, not only when it
// is minted: once the consent cookie no longer says yes, an `og-vid` the browser still sends is
// ignored, and the answer to an owner that asked for it deletes it.
import { describe, expect, it, vi } from 'vitest';
import type { ServerApp } from '../src/plugin/index.ts';
import type { VaryOwner } from '../src/plugin/vary.ts';

vi.mock('$app/env', () => ({ building: false, browser: false, dev: false, version: 'test' }));

const { handle } = await import('../src/hooks.ts');
const { ownerHandle } = await import('../src/plugin/owners.ts');

const KEPT = 'abcdef0123456789abcdef0123456789';
const DELETED = 'og-vid=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure';
const VID = { days: 400, requires: { cookie: 'consent-cookie', value: 'yes' } };

function asking_owner(): { owner: VaryOwner; app: () => ServerApp<unknown> } {
	let wired: ServerApp<unknown> | undefined;
	const owner: VaryOwner = {
		prefix: 't:',
		wire(app) {
			wired = app;
		}
	};
	return { owner, app: () => wired! };
}

/** One request with `cookie`; `ask`: an owner asks for the browser id while the page renders. */
async function serve(cookie: string, ask = true, vid: typeof VID | { days: number } = VID) {
	const { owner, app } = asking_owner();
	const url = new URL('/p', 'https://app.test');
	const event = {
		url,
		request: new Request(url, { headers: cookie ? { cookie } : {} }),
		getClientAddress: () => '203.0.113.7',
		cookies: { get: () => undefined, getAll: () => [], set() {}, delete() {} },
		route: { id: '/p' },
		params: {},
		isDataRequest: false,
		setHeaders() {},
		platform: undefined,
		locals: {}
	};
	let id: string | undefined = 'never asked';
	const res = await handle({ vary: { owners: [ownerHandle(owner)] }, vid })({
		event: event as never,
		resolve: async () => {
			if (ask) id = app().browserId(event.request);
			return new Response('page', { headers: { 'cache-control': 'public, max-age=60' } });
		}
	});
	await res.text();
	return { id, set: res.headers.getSetCookie(), cc: res.headers.get('cache-control') };
}

describe('a browser id whose consent was withdrawn', () => {
	it('is ignored when the consent cookie says no, and the answer deletes it', async () => {
		const r = await serve(`og-vid=${KEPT}; consent-cookie=no`);
		expect(r.id).toBeUndefined();
		expect(r.set).toEqual([DELETED]);
		expect(r.cc).toBe('private, no-store');
	});

	it('is ignored when the consent cookie is gone, and the answer deletes it', async () => {
		const r = await serve(`og-vid=${KEPT}`);
		expect(r.id).toBeUndefined();
		expect(r.set).toEqual([DELETED]);
	});

	it('is deleted only by an answer an owner asked for it on', async () => {
		const r = await serve(`og-vid=${KEPT}; consent-cookie=no`, false);
		expect(r.set).toEqual([]);
		expect(r.cc).toBe('public, max-age=60');
	});

	it('is used, and kept, while the consent cookie says yes', async () => {
		const r = await serve(`og-vid=${KEPT}; consent-cookie=yes`);
		expect(r.id).toBe(KEPT);
		expect(r.set).toEqual([]);
	});

	it('is used, and kept, when no consent is required', async () => {
		const r = await serve(`og-vid=${KEPT}`, true, { days: 400 });
		expect(r.id).toBe(KEPT);
		expect(r.set).toEqual([]);
	});
});
