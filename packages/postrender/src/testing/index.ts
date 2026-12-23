/**
 * `@ogygia/postrender/testing` (§24.3, §18.7): the conformance kits a backend and an edge run in
 * their own tests (they register vitest tests), the differential test, the emulator and its test
 * certificate.
 *
 * @packageDocumentation
 */
import { scope } from '@ogygia/machine';
import { describe, expect, it } from 'vitest';
import type { Backend, PageEntry, VaryEntry } from '../types.ts';

export { TEST_EDGE_CERT, type TestCert } from './cert.ts';
export { differential, type DifferentialOptions } from './differential.ts';
export { edgeConformance, type EdgeConformanceOptions } from './edge-conformance.ts';
export {
	emulate,
	type EmulateOptions,
	type EmulatorProfile,
	type FetchOrigin,
	type NodeOrigin
} from './emulate.ts';

const leaf = (
	value: string,
	o: { written: number; expires: number; build?: string }
): VaryEntry<PageEntry> => ({
	kind: 'leaf',
	varies: [],
	value: { resource: value } as PageEntry,
	build: o.build ?? 'b1',
	host: 'example.com',
	read: o.written,
	written: o.written,
	expires: o.expires
});

const value_of = (e: VaryEntry<PageEntry> | null): string | null =>
	e?.kind === 'leaf' ? e.value.resource : null;

const FAR = 8.64e15;

/** Waits out a backend's per-key write rate (`caps.keyWritesPerSec`), so a second write to one
 *  key is not refused for its rate. */
const pace = (b: Backend): Promise<void> =>
	new Promise((r) => {
		const rate = b.caps.keyWritesPerSec;
		if (rate === undefined) r();
		else scope().timeout(r, 1000 / rate + 50);
	});

/**
 * Registers the tests every backend passes (core's `VaryBackend` contract, §11.1, §29.4): a put
 * reads back; `ifOlderThan` writes only over an older write of the same build and host; an entry
 * past its `expires` reads as none; evicts by id, id prefix and tag reach exactly their entries; a
 * `meta` `ifAbsent` put and a fenced delete keep one holder; and, where `caps.atomicCompare`, two
 * racing compares write once. `make` returns a fresh, empty backend.
 */
export function backendConformance(make: () => Backend): void {
	describe(`backend conformance`, () => {
		it('a put reads back', async () => {
			const b = make();
			expect(
				await b.put('k1', leaf('one', { written: 1, expires: FAR }), {
					ttl: 60_000,
					id: '/a',
					tags: []
				})
			).toBe(true);
			expect(value_of((await b.get('k1')) as VaryEntry<PageEntry> | null)).toBe('one');
		});

		it('ifOlderThan writes only over an older write of the same build and host', async () => {
			const b = make();
			const o = { ttl: 60_000, id: '/a', tags: [] };
			await b.put('k', leaf('first', { written: 10, expires: FAR }), o);
			await pace(b);
			expect(
				await b.put('k', leaf('late', { written: 20, expires: FAR }), { ...o, ifOlderThan: 5 })
			).toBe(false);
			expect(value_of((await b.get('k')) as VaryEntry<PageEntry> | null)).toBe('first');
			await pace(b);
			expect(
				await b.put('k', leaf('newer', { written: 20, expires: FAR }), { ...o, ifOlderThan: 15 })
			).toBe(true);
			await pace(b);
			expect(
				await b.put('k', leaf('other build', { written: 30, expires: FAR, build: 'b2' }), {
					...o,
					ifOlderThan: 1
				})
			).toBe(true);
		});

		it('an entry past its expires reads as none', async () => {
			const b = make();
			await b.put('old', leaf('old', { written: 1, expires: 2 }), {
				ttl: 60_000,
				id: '/a',
				tags: []
			});
			expect(await b.get('old')).toBeNull();
		});

		it('evicts by id, id prefix and tag reach exactly their entries', async () => {
			const b = make();
			const put = (k: string, id: string, tags: string[]) =>
				b.put(k, leaf(k, { written: 1, expires: FAR }), { ttl: 60_000, id, tags });
			await put('a', '/fr/a', ['t1']);
			await put('b', '/fr/b', ['t2']);
			await put('c', '/de/c', ['t2']);
			await put('d', '/fright', []);
			expect([...(await b.evict({ ids: ['/fr/a'] }))]).toEqual(['/fr/a']);
			expect(await b.get('a')).toBeNull();
			expect([...(await b.evict({ tags: ['t2'] }))].sort()).toEqual(['/de/c', '/fr/b']);
			expect(await b.get('b')).toBeNull();
			expect(await b.get('c')).toBeNull();
			expect(value_of((await b.get('d')) as VaryEntry<PageEntry> | null)).toBe('d');
			await put('e', '/fr/e', []);
			expect([...(await b.evict({ idPrefix: '/fr/' }))]).toEqual(['/fr/e']);
			expect(value_of((await b.get('d')) as VaryEntry<PageEntry> | null)).toBe('d');
		});

		it('a meta ifAbsent put and a fenced delete keep one holder', async () => {
			const b = make();
			expect(await b.meta.put('lease', 'one', { ttl: 60, ifAbsent: true })).toBe(true);
			expect(await b.meta.put('lease', 'two', { ttl: 60, ifAbsent: true })).toBe(false);
			expect(await b.meta.delete('lease', 'two')).toBe(false);
			expect(await b.meta.get('lease')).toBe('one');
			expect(await b.meta.delete('lease', 'one')).toBe(true);
			expect(await b.meta.get('lease')).toBeNull();
		});

		it('two racing compares write once where the backend says its compares are atomic', async () => {
			const b = make();
			if (!b.caps.atomicCompare) return;
			const o = { ttl: 60_000, id: '/a', tags: [] };
			const got = await Promise.all([
				b.put('race', leaf('x', { written: 5, expires: FAR }), { ...o, ifOlderThan: 1 }),
				b.put('race', leaf('y', { written: 5, expires: FAR }), { ...o, ifOlderThan: 1 })
			]);
			expect(got.filter(Boolean).length).toBe(1);
			const leases = await Promise.all([
				b.meta.put('l', 'a', { ttl: 60, ifAbsent: true }),
				b.meta.put('l', 'b', { ttl: 60, ifAbsent: true })
			]);
			expect(leases.filter(Boolean).length).toBe(1);
		});
	});
}
