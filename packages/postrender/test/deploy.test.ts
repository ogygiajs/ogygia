// The deploy check (§14.1): snapshot, evict, move the edges (purges, the KVS pointer), then the marker.
import { describe, expect, it } from 'vitest';
import { clock } from '@ogygia/machine';
import { deploy, DEPLOY_RETRY_MS, MARKER_KEY, read_marker, snapshot_key } from '../src/deploy.ts';
import { memory } from '../src/backends/memory.ts';

function rig(o: { holds?: string; evict_fails?: boolean } = {}) {
	const b = memory({ maxBytes: 1 << 20 });
	const steps: string[] = [];
	const d = deploy({
		meta: b.meta,
		max_value_bytes: 200,
		leaves: async (build) => {
			steps.push(`leaves ${build}`);
			return Array.from({ length: 6 }, (_, i) => ({
				kind: 'page' as const,
				id: `/p${i}`,
				host: 'h'
			}));
		},
		evict: async (build) => {
			steps.push(`evict ${build}`);
			if (o.evict_fails) throw new Error('down');
		},
		moving: (build, previous) => steps.push(`move ${previous ?? 'none'} to ${build}`)
	});
	return { b, d, steps, holds: async () => read_marker(await b.meta.get(MARKER_KEY)) };
}

describe('the deploy check', () => {
	it('a first deploy finds no build before, and moves the edges and the marker', async () => {
		const r = rig();
		expect(await r.d.check('b2')).toBe(undefined);
		expect((await r.holds())?.build).toBe('b2');
		expect(r.steps).toEqual(['move none to b2']);
	});

	it('a deploy over another build snapshots its leaves before it evicts them, then moves the edges and the marker', async () => {
		const r = rig();
		await r.b.meta.put(MARKER_KEY, JSON.stringify({ build: 'b1', previous: null, sources: {} }), {
			ttl: 60
		});
		expect(await r.d.check('b2')).toBe('b1');
		expect(r.steps).toEqual(['leaves b1', 'evict b1', 'move b1 to b2']);
		expect(await r.holds()).toEqual({ build: 'b2', previous: 'b1', sources: {} });
		const snap = await r.d.snapshot('b1');
		expect(snap.map((l) => l.id)).toEqual(['/p0', '/p1', '/p2', '/p3', '/p4', '/p5']);
		// (chunked to the backend's value cap)
		expect(await r.b.meta.get(snapshot_key('b1', 1))).not.toBe(null);
	});

	it('an evict that fails leaves the marker where it was, the snapshot written', async () => {
		const r = rig({ evict_fails: true });
		await r.b.meta.put(MARKER_KEY, JSON.stringify({ build: 'b1', previous: null, sources: {} }), {
			ttl: 60
		});
		await expect(r.d.check('b2')).rejects.toThrow('down');
		expect((await r.holds())?.build).toBe('b1');
		expect((await r.d.snapshot('b1')).length).toBe(6);
	});

	it('a marker that does not parse is no marker: the check writes this build’s over it', async () => {
		const r = rig();
		await r.b.meta.put(MARKER_KEY, '{not json', { ttl: 60 });
		expect(await r.d.check('b2')).toBe(undefined);
		expect((await r.holds())?.build).toBe('b2');
		expect(r.steps).toEqual(['move none to b2']);
	});

	it('a snapshot chunk that does not parse fails the read, never reads as fewer leaves', async () => {
		const r = rig();
		await r.b.meta.put(snapshot_key('b1', 0), '{not json', { ttl: 60 });
		await expect(r.d.snapshot('b1')).rejects.toThrow(SyntaxError);
	});

	it('a check tried again after it read the marker never writes over a build moved since (#2855)', async () => {
		const mono = clock.mono;
		let now = 0;
		(clock as { mono: () => number }).mono = () => now;
		try {
			let fails = true;
			const b = memory({ maxBytes: 1 << 20 });
			const d = deploy({
				meta: b.meta,
				max_value_bytes: 1000,
				leaves: async () => [],
				evict: async () => {
					if (fails) throw new Error('down');
				},
				moving: () => {}
			});
			await b.meta.put(MARKER_KEY, JSON.stringify({ build: 'b1', previous: null, sources: {} }), {
				ttl: 60
			});
			await expect(d.check('b2')).rejects.toThrow('down');
			await b.meta.put(MARKER_KEY, JSON.stringify({ build: 'b3', previous: 'b1', sources: {} }), {
				ttl: 60
			});
			fails = false;
			now = DEPLOY_RETRY_MS;
			expect(await d.check('b2')).toBe('b1');
			expect(read_marker(await b.meta.get(MARKER_KEY))?.build).toBe('b3');
		} finally {
			(clock as { mono: () => number }).mono = mono;
		}
	});

	it('one check per build per process: the second ask hears the first answer', async () => {
		const r = rig();
		await r.b.meta.put(MARKER_KEY, JSON.stringify({ build: 'b1', previous: null, sources: {} }), {
			ttl: 60
		});
		const [a, b] = await Promise.all([r.d.check('b2'), r.d.check('b2')]);
		expect([a, b]).toEqual(['b1', 'b1']);
		expect(await r.d.check('b2')).toBe('b1');
		expect(r.steps.filter((s) => s.startsWith('evict')).length).toBe(1);
	});

	it('a check whose answer was not kept runs again on the next ask and answers the same build, evicting nothing twice', async () => {
		// (no answer is kept, as a full cache keeps none: the simulator's buggify point)
		const platform = globalThis as { buggify?: (point: string) => boolean };
		platform.buggify = (point) => point === 'flights.not-kept';
		try {
			const r = rig();
			await r.b.meta.put(MARKER_KEY, JSON.stringify({ build: 'b1', previous: null, sources: {} }), {
				ttl: 60
			});
			expect(await r.d.check('b2')).toBe('b1');
			expect(await r.d.check('b2')).toBe('b1');
			expect(r.steps).toEqual(['leaves b1', 'evict b1', 'move b1 to b2']);
			expect((await r.holds())?.build).toBe('b2');
		} finally {
			delete platform.buggify;
		}
	});
});

describe('the deploy check tried again', () => {
	it('keeps the snapshot written before its first evict: a retry after the evict landed never empties it', async () => {
		const b = memory({ maxBytes: 1 << 20 });
		let leaves = [{ kind: 'page' as const, id: '/p', host: 'h' }];
		let marker_fails = true;
		const put = b.meta.put.bind(b.meta);
		b.meta.put = async (k, v, o) => {
			if (k === MARKER_KEY && marker_fails) throw new Error('lost');
			return put(k, v, o);
		};
		const mono = clock.mono;
		let now = 0;
		(clock as { mono: () => number }).mono = () => now;
		try {
			const d = deploy({
				meta: b.meta,
				max_value_bytes: 1000,
				leaves: async () => leaves,
				evict: async () => {
					leaves = [];
				},
				moving: () => {}
			});
			await put(MARKER_KEY, JSON.stringify({ build: 'b1', previous: null, sources: {} }), {
				ttl: 60
			});
			await expect(d.check('b2')).rejects.toThrow('lost');
			marker_fails = false;
			now = DEPLOY_RETRY_MS;
			expect(await d.check('b2')).toBe('b1');
			expect((await d.snapshot('b1')).map((l) => l.id)).toEqual(['/p']);
		} finally {
			(clock as { mono: () => number }).mono = mono;
		}
	});
});
