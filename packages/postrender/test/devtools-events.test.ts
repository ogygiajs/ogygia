// The page store's devtools events (§18.2, domain `server.postrender`): what each request did, and
// for a browser with devtools on (whose request is its own and never served from the store), what
// the store holds for the page.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
	// (a devtools build that a browser switches on with its cookie)
	(globalThis as Record<string, unknown>).__OGYGIA_DEVTOOLS__ = true;
	(globalThis as Record<string, unknown>).__OGYGIA_DEVTOOLS_LAZY__ = true;
});

import { set_server_devtools_recorder } from '../../core/src/events/server-registry.ts';
import type { DevtoolsEventInput } from '../../core/src/contract/events.ts';
import { postrender } from '../src/postrender.ts';
import { memory } from '../src/backends/memory.ts';
import { app, html_page } from './harness.ts';

const T0 = Date.UTC(2026, 0, 1);
const DEVTOOLS_ON = { cookie: 'og_devtools=on' };
const idle = async (n = 5) => {
	for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
};

let events: DevtoolsEventInput[] = [];
beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(T0);
	events = [];
});
afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

const store_events = () => events.flatMap((e) => (e.name === 'server.postrender' ? [e] : []));

function site() {
	const s = postrender({ backend: memory({ maxBytes: 1 << 20 }), fresh: { ttl: 60, sie: 600 } });
	const a = app({ postrender: s }, () => html_page('p'));
	// (after the handle installed its own: every event, whichever request it is of)
	set_server_devtools_recorder((e) => void events.push(e));
	return { s, a };
}

describe('the page store in devtools', () => {
	it('a request reports its lookup, its walk and what was stored, with the leaf’s freshness and tags', async () => {
		const { a } = site();
		await a.serve('/p');
		await idle();
		const ops = store_events().map((e) => e.op);
		expect(ops).toEqual(['lookup', 'walk', 'stored']);
		const stored = store_events().find((e) => e.op === 'stored')!;
		expect(stored.url).toBe('/p');
		expect(stored.fresh).toMatchObject({ ttl: 60, sie: 600, until: null });
		expect(stored.tags!.length).toBeGreaterThan(0);
		expect(stored.bytes).toBeGreaterThan(0);
	});

	it('with devtools on, the store reports the page it holds, read-only: its tree, freshness and tags', async () => {
		const { a } = site();
		await a.serve('/p');
		await idle();
		events = [];
		const mine = await a.serve('/p', { headers: DEVTOOLS_ON });
		// (the browser's own page: rendered for it, never served from the store)
		expect(a.renders).toBe(2);
		expect(mine.response.headers.get('cache-control') ?? '').not.toMatch(/public/);
		const got = store_events();
		expect(got.map((e) => e.op)).toEqual(['lookup', 'walk', 'hit']);
		expect(got[0]!.tree!.length).toBeGreaterThan(0);
		expect(got[2]!.fresh).toMatchObject({ ttl: 60 });
		expect(got[2]!.tags!.length).toBeGreaterThan(0);
	});

	it('a refusal reports its code', async () => {
		const s = postrender({ backend: memory({ maxBytes: 1 << 20 }) });
		const a = app({ postrender: s }, () => html_page('p', { 'set-cookie': 'a=1' }));
		set_server_devtools_recorder((e) => void events.push(e));
		await a.serve('/p');
		expect(store_events().find((e) => e.op === 'refused')?.code).toBe('set_cookie');
	});

	it('an evict reports what it reached', async () => {
		const { s, a } = site();
		await a.serve('/p');
		await idle();
		await s.evict({ path: '/p' });
		const e = store_events().find((x) => x.op === 'evicted')!;
		expect(e.what).toBe('{"path":"/p"}');
		expect(e.count).toBe(1);
	});
});
