/**
 * A deploy is a write: a page stored by one build is never served by the next (#947). Prerender is
 * the special case where the only write is a deploy. The new build is
 * found the way federation finds it for its peers (the `lastBuild` marker), once per boot, and one
 * answer serves both: whichever asks first, the page path or federation's deploy thaw.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { clock, scope } from '@ogygia/machine';
import { startPlugin } from '@ogygia/core/plugin/testing';
import { ask } from '../../core/src/plugin/hooks.ts';
import server, { type PostrenderServerOptions } from '../src/server.ts';
import { install, mark_handled, reset_for_tests, type Runtime } from '../src/registry.ts';
import { MemoryStore } from '../src/memory-store.ts';

/** The build this "process" runs: a test boots another by changing it. */
const env = vi.hoisted(() => ({ version: 'v1' }));
vi.mock('$app/env', () => ({
	building: false,
	dev: false,
	get version() {
		return env.version;
	}
}));

const options: PostrenderServerOptions = { ttl: 60, default: true };
const { ctx } = startPlugin(server, { name: '@ogygia/postrender', options });
const jar = { get: () => undefined, getAll: () => [], set: () => {}, delete: () => {} };

afterEach(() => {
	reset_for_tests();
	env.version = 'v1';
});

/** Boot `version` on the shared `store`: a new process, the same store. */
function boot(version: string, store: MemoryStore) {
	reset_for_tests();
	env.version = version;
	return visitor(version, install({ store }));
}

/** Boot `version` on the shared `store` in a second process beside this one: this process's handle
 *  is not replaced, so the instance booted before keeps running. */
function boot_beside(version: string, store: MemoryStore) {
	env.version = version;
	return visitor(version, { store, edges: [], life: scope() });
}

function visitor(version: string, runtime: Runtime) {
	/** A visitor's GET of `path`: the stored copy's HTML, or null when the page renders (and is then
	 *  stored with `rendered`). */
	return async (path: string, rendered = `<p>${version}</p>`): Promise<string | null> => {
		// (this process runs its own build, whichever booted last)
		env.version = version;
		const c = ctx(new Request(`http://x.test${path}`), { cookies: jar as never });
		mark_handled(c.event, runtime);
		try {
			const hit = await server.page?.(c);
			if (hit) return hit.text();
			await server.response?.(
				c,
				new Response(`<html><head></head><body>${rendered}</body></html>`, {
					headers: { 'content-type': 'text/html' }
				})
			);
			return null;
		} finally {
			await server.done?.(c);
		}
	};
}

describe('a deploy is a write for the app’s own stored pages', () => {
	it('a page stored by the old build is not served by the new one: it renders, and is stored again', async () => {
		const store = new MemoryStore();
		const v1 = boot('v1', store);
		expect(await v1('/a/')).toBeNull();
		expect(await v1('/a/')).toContain('<p>v1</p>');

		const v2 = boot('v2', store);
		expect(await v2('/a/')).toBeNull(); // the old build's page is gone: it renders
		expect(await v2('/a/')).toContain('<p>v2</p>');
	});

	it('the same build booting again keeps its pages', async () => {
		const store = new MemoryStore();
		const v1 = boot('v1', store);
		expect(await v1('/a/')).toBeNull();
		const again = boot('v1', store);
		expect(await again('/a/')).toContain('<p>v1</p>');
	});

	it('federation asked first: the page path still finds the new build (one answer for both)', async () => {
		const store = new MemoryStore();
		const v1 = boot('v1', store);
		expect(await v1('/a/')).toBeNull();

		const v2 = boot('v2', store);
		// a producer's first federation request asks before any page is read
		expect(await ask.lastBuild('v2')).toBe('v1');
		expect(await v2('/a/')).toBeNull();
	});

	it('the page path asked first: federation still hears the previous build', async () => {
		const store = new MemoryStore();
		const v1 = boot('v1', store);
		expect(await v1('/a/')).toBeNull();

		const v2 = boot('v2', store);
		expect(await v2('/a/')).toBeNull();
		expect(await ask.lastBuild('v2')).toBe('v1');
	});
});

// The build label is the truth: an entry is served only to the build that stored it. The boot's drop
// is early cleanup (it also purges the edges); the read is what a rolling deploy cannot get past.
describe('a stored page is served only to the build that stored it', () => {
	it('an old instance still running stores a page after the new build’s check: the new build does not serve it', async () => {
		const store = new MemoryStore();
		const v1 = boot('v1', store);
		expect(await v1('/x/')).toBeNull(); // v1's boot check ran
		const v2 = boot_beside('v2', store);
		expect(await v2('/x/')).toBeNull(); // v2's boot check ran: the marker is v2

		// the old instance, still serving during the rollout, stores /a/
		expect(await v1('/a/')).toBeNull();
		expect(await v1('/a/')).toContain('<p>v1</p>'); // its own build's page: it is served to v1
		expect(await v2('/a/')).toBeNull(); // never to v2: it renders
		expect(await v2('/a/')).toContain('<p>v2</p>');
	});

	it('a page stored before builds were recorded is not served', async () => {
		const store = new MemoryStore();
		const v2 = boot('v2', store);
		expect(await v2('/x/')).toBeNull(); // the marker is v2
		await store.put(
			'/legacy/',
			{
				kind: 'page',
				html: '<html><head></head><body><p>legacy</p></body></html>',
				headers: { 'content-type': 'text/html' },
				created: Date.now() // wall: a stored entry's creation time is wall time
			},
			{ ttl: 60, tags: [] }
		);
		expect(await v2('/legacy/')).toBeNull();
	});
});

describe('the build marker on a store that bills each write (Workers KV)', () => {
	it('a boot of the build the store already holds writes no marker', async () => {
		const store = new MemoryStore();
		const v1 = boot('v1', store);
		await v1('/a/');
		const put = vi.spyOn(store, 'put');
		const again = boot('v1', store);
		await again('/a/');
		expect(put.mock.calls.filter(([key]) => key === '\0og:build')).toHaveLength(0);
	});

	it('federation asking for the last build hears a check that failed as a failure', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const store = new MemoryStore();
		vi.spyOn(store, 'get').mockRejectedValue(new Error('KV down'));
		boot('v1', store);
		await expect(ask.lastBuild('v1')).rejects.toThrow('KV down');
	});

	it('the old build’s pages failing to evict leave the marker on the old build', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const store = new MemoryStore();
		const v1 = boot('v1', store);
		await v1('/a/');
		vi.spyOn(store, 'evictByTag').mockRejectedValue(new Error('evict down'));
		boot('v2', store);
		await expect(ask.lastBuild('v2')).rejects.toThrow('evict down');
		const marker = await store.get('\0og:build');
		expect(marker?.kind === 'page' && marker.html).toBe('v1');
	});

	it('the marker write landing and then failing still answers the build before on the next try, so federation still owes the thaw (#2853)', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const store = new MemoryStore();
		const v1 = boot('v1', store);
		await v1('/a/');
		const real = store.put.bind(store);
		vi.spyOn(store, 'put').mockImplementationOnce(async (...args) => {
			await real(...args);
			throw new Error('KV timed out after the write');
		});
		let now = 0;
		vi.spyOn(clock, 'mono').mockImplementation(() => now);
		boot('v2', store);
		await expect(ask.lastBuild('v2')).rejects.toThrow('KV timed out after the write');
		now = 30_000;
		expect(await ask.lastBuild('v2')).toBe('v1');
	});

	it('an old build’s check tried again after its marker write landed and failed does not write over the marker a newer build wrote since (#2855)', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const store = new MemoryStore();
		const v1 = boot('v1', store);
		await v1('/a/');
		const real = store.put.bind(store);
		vi.spyOn(store, 'put').mockImplementationOnce(async (...args) => {
			await real(...args);
			throw new Error('KV timed out after the write');
		});
		let now = 0;
		vi.spyOn(clock, 'mono').mockImplementation(() => now);
		boot('v2', store);
		await expect(ask.lastBuild('v2')).rejects.toThrow('KV timed out after the write');
		const newer_build_moves_marker = () =>
			real(
				'\0og:build',
				{ kind: 'page', html: 'v3', headers: {}, created: 0 },
				{ ttl: 60, tags: [] }
			);
		await newer_build_moves_marker();
		now = 30_000;
		expect(await ask.lastBuild('v2')).toBe('v1');
		const marker = await store.get('\0og:build');
		expect(marker?.kind === 'page' && marker.html).toBe('v3');
	});

	it('an old build’s check tried again after its evict failed, with nothing written, does not write over the marker a newer build wrote since', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const store = new MemoryStore();
		const v1 = boot('v1', store);
		await v1('/a/');
		vi.spyOn(store, 'evictByTag').mockRejectedValueOnce(new Error('evict down'));
		let now = 0;
		vi.spyOn(clock, 'mono').mockImplementation(() => now);
		boot('v2', store);
		await expect(ask.lastBuild('v2')).rejects.toThrow('evict down');
		await store.put(
			'\0og:build',
			{ kind: 'page', html: 'v3', headers: {}, created: 0 },
			{ ttl: 60, tags: [] }
		);
		now = 30_000;
		expect(await ask.lastBuild('v2')).toBe('v1');
		const marker = await store.get('\0og:build');
		expect(marker?.kind === 'page' && marker.html).toBe('v3');
	});

	it('a check tried again after the old build’s evict failed and the store lost its marker still drops the old build’s pages and writes this build', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const store = new MemoryStore();
		const v1 = boot('v1', store);
		await v1('/a/');
		vi.spyOn(store, 'evictByTag').mockRejectedValueOnce(new Error('evict down'));
		let now = 0;
		vi.spyOn(clock, 'mono').mockImplementation(() => now);
		boot('v2', store);
		await expect(ask.lastBuild('v2')).rejects.toThrow('evict down');
		await store.evict('\0og:build');
		now = 30_000;
		expect(await ask.lastBuild('v2')).toBe('v1');
		const marker = await store.get('\0og:build');
		expect(marker?.kind === 'page' && marker.html).toBe('v2');
		expect(await store.size()).toBe(1);
	});

	it('a check that failed is not tried again on every request', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const store = new MemoryStore();
		const get = vi.spyOn(store, 'get').mockImplementation(async (key) => {
			if (key === '\0og:build') throw new Error('KV down');
			return null;
		});
		const v1 = boot('v1', store);
		for (let i = 0; i < 5; i++) await v1(`/p${i}/`);
		expect(get.mock.calls.filter(([key]) => key === '\0og:build')).toHaveLength(1);
	});
});
