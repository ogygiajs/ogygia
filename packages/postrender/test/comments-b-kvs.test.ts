import { scope } from '@ogygia/machine';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	KVS_HEADROOM_BYTES,
	PUBLISH_ATTEMPT_MS,
	PUBLISH_LEASE_SEC,
	PUBLISH_POLICY
} from '../src/defaults.ts';
import { kvs_keys, publisher, type PublisherOptions } from '../src/kvs.ts';
import type { KvsState } from '../src/targets/kvs-limits.ts';
import type { KvOp, MetaStore } from '../src/types.ts';

const APP = 'app';

function rig(o: Partial<PublisherOptions> & { bytes?: number } = {}) {
	const kv = new Map<string, string>();
	let etag = 1;
	let lease: string | null = null;
	const lease_calls: string[] = [];
	const updates: (readonly KvOp[])[] = [];
	const waits: number[] = [];
	let describes = 0;
	let answer: (ops: readonly KvOp[]) => 'ok' | 'stale' | 'throw' = () => 'ok';
	const lease_store: MetaStore = {
		get: async () => lease,
		put: async (_key, value) => {
			lease_calls.push(`put ${value}`);
			if (lease !== null) return false;
			lease = value;
			return true;
		},
		delete: async (_key, if_value) => {
			lease_calls.push(`delete ${if_value}`);
			if (lease === null || (if_value !== undefined && lease !== if_value)) return false;
			lease = null;
			return true;
		}
	};
	const p = publisher({
		name: 'test',
		app: APP,
		lease: lease_store,
		now: () => 0,
		wait: async (ms) => {
			waits.push(ms);
		},
		store: {
			describe: async (): Promise<KvsState> => {
				describes++;
				return { etag: String(etag), bytes: o.bytes ?? 0 };
			},
			update: async (ops, at) => {
				updates.push(ops);
				const a = answer(ops);
				if (a === 'throw') throw new Error('down');
				if (a === 'stale' || at !== String(etag)) return 'stale';
				for (const op of ops)
					if ('put' in op) kv.set(op.put, op.value);
					else kv.delete(op.delete);
				etag++;
				return 'ok';
			},
			list: (prefix) => {
				const keys = [...kv.keys()].filter((k) => k.startsWith(prefix));
				return (async function* () {
					yield* keys;
				})();
			}
		},
		...o
	});
	return {
		p,
		kv,
		updates,
		waits,
		lease_calls,
		describes: () => describes,
		take_lease_as: (v: string | null) => {
			lease = v;
		},
		answer_with: (f: typeof answer) => {
			answer = f;
		}
	};
}

const put = (k: string, v = 'v'): KvOp => ({ put: k, value: v });

afterEach(() => {
	vi.restoreAllMocks();
	vi.useRealTimers();
});

describe('the KVS publisher', () => {
	it('lets go of the lease by its own token only', async () => {
		const r = rig();
		r.p.queue([put('a')]);
		await r.p.idle();
		const taken = r.lease_calls[0]!.slice('put '.length);
		expect(r.lease_calls).toEqual([`put ${taken}`, `delete ${taken}`]);
	});

	it('sends at most batchKeys ops per batch, and a sweep in a batch of its own', async () => {
		const r = rig({ batchKeys: 2 });
		r.kv.set(`${kvs_keys.nodes(APP, 'old')}r.x`, 'v');
		r.p.queue([put('a'), put('b'), put('c'), { sweep: kvs_keys.nodes(APP, 'old') }, put('d')]);
		await r.p.idle();
		expect(r.updates).toEqual([
			[put('a'), put('b')],
			[put('c')],
			[{ delete: `${kvs_keys.nodes(APP, 'old')}r.x` }],
			[put('d')]
		]);
	});

	it('near a full store sends its deletes and the pointer, drops its other puts and says so', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const r = rig({ kvBytes: KVS_HEADROOM_BYTES + 10, bytes: 10 });
		r.p.queue([put('a'), { delete: 'b' }, put(kvs_keys.pointer(APP), 'b8')]);
		await r.p.idle();
		expect(r.updates).toEqual([[{ delete: 'b' }, put(kvs_keys.pointer(APP), 'b8')]]);
		expect(warn.mock.calls.flat().join(' ')).toContain('postrender_kvs_full');
	});

	it('keeps a newer value queued for a key while its older value was being sent', async () => {
		const r = rig();
		let first = true;
		r.answer_with(() => {
			if (first) r.p.queue([put('a', 'v2')]);
			first = false;
			return 'ok';
		});
		r.p.queue([put('a', 'v1')]);
		await r.p.idle();
		expect(r.updates).toEqual([[put('a', 'v1')], [put('a', 'v2')]]);
		expect(r.kv.get('a')).toBe('v2');
	});

	it('finding the lease taken, asks again after a third of an attempt', async () => {
		const r = rig({
			wait: async (ms) => {
				r.waits.push(ms);
				r.take_lease_as(null);
			}
		});
		r.take_lease_as('another');
		r.p.queue([put('a')]);
		await r.p.idle();
		expect(r.waits[0]).toBe(PUBLISH_ATTEMPT_MS / 3);
		expect(r.kv.get('a')).toBe('v');
	});

	it('holding the lease, waits one turn before it batches, so ops queued in that turn go in the same batch', async () => {
		let queued_late = false;
		const r = rig({
			wait: async () => {
				if (queued_late) return;
				queued_late = true;
				r.p.queue([put('b')]);
			}
		});
		r.p.queue([put('a')]);
		await r.p.idle();
		expect(r.updates[0]).toEqual([put('a'), put('b')]);
	});

	it('with too little of its lease left for an attempt, lets the lease go and takes it again before it sends', async () => {
		let now = 0;
		let waned = false;
		const r2 = rig({
			now: () => now,
			store: {
				describe: async () => {
					if (!waned) {
						waned = true;
						now = PUBLISH_LEASE_SEC * 1000 - PUBLISH_ATTEMPT_MS + 1;
					}
					return { etag: '1', bytes: 0 };
				},
				update: async (ops) => {
					r2.updates.push(ops);
					return 'ok';
				},
				list: () => (async function* () {})()
			}
		});
		r2.p.queue([put('a')]);
		await r2.p.idle();
		expect(r2.lease_calls.map((c) => c.split(' ')[0])).toEqual(['put', 'delete', 'put', 'delete']);
		expect(r2.updates).toEqual([[put('a')]]);
	});

	it('on a 409 reads the ETag again and sends the batch again, never counting it done', async () => {
		const r = rig();
		let stale = true;
		r.answer_with(() => {
			const a = stale ? 'stale' : 'ok';
			stale = false;
			return a;
		});
		r.p.queue([put('a')]);
		await r.p.idle();
		expect(r.updates).toEqual([[put('a')], [put('a')]]);
		expect(r.describes()).toBe(2);
		expect(r.kv.get('a')).toBe('v');
	});

	it('gives a batch up after the publish policy runs out, says so and drops it from the queue', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const r = rig();
		r.answer_with(() => 'throw');
		r.p.queue([put('a')]);
		await r.p.idle();
		expect(r.updates.length).toBe(PUBLISH_POLICY.attempts);
		expect(r.p.queued()).toEqual([]);
		expect(warn.mock.calls.flat().join(' ')).toContain('postrender_publish_failed');
	});

	it('a deploy publishes the new build’s nodes before it moves the pointer', async () => {
		const r = rig({ batchKeys: 1 });
		r.p.deploy('b8new', [put('app.n.b8new.r.x'), put('app.n.b8new.r.y')]);
		await r.p.idle();
		expect(r.updates.flat()).toEqual([
			put('app.n.b8new.r.x'),
			put('app.n.b8new.r.y'),
			put(kvs_keys.pointer(APP), 'b8new')
		]);
	});

	it('a sweep deletes the old build’s nodes and never a node of the build the pointer names', async () => {
		const r = rig();
		r.kv.set(kvs_keys.pointer(APP), 'b8new');
		r.kv.set(`${kvs_keys.nodes(APP, 'b8old')}r.x`, 'v');
		r.kv.set(`${kvs_keys.nodes(APP, 'b8new')}r.x`, 'v');
		r.p.sweep('b8old');
		await r.p.idle();
		expect([...r.kv.keys()].sort()).toEqual([
			kvs_keys.pointer(APP),
			`${kvs_keys.nodes(APP, 'b8new')}r.x`
		]);
	});

	it('a lease store that throws is said, waited out like a taken lease, and asked again', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		let puts = 0;
		const r = rig({
			lease: {
				get: async () => null,
				put: async () => {
					if (puts++ === 0) throw new Error('down');
					return true;
				},
				delete: async () => true
			}
		});
		r.p.queue([put('a')]);
		await r.p.idle();
		expect(r.waits[0]).toBe(PUBLISH_ATTEMPT_MS / 3);
		expect(r.kv.get('a')).toBe('v');
		expect(warn.mock.calls.flat().join(' ')).toContain('postrender_publish_failed');
	});

	it('a lease that fails to let go is said, and the publisher still goes idle', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const r = rig({
			lease: {
				get: async () => null,
				put: async () => true,
				delete: async () => {
					throw new Error('down');
				}
			}
		});
		r.p.queue([put('a')]);
		await r.p.idle();
		expect(r.kv.get('a')).toBe('v');
		expect(warn.mock.calls.flat().join(' ')).toContain('postrender_publish_failed');
	});

	it('a store that fails to describe itself is waited out as a failed send, and the batch goes on the next try', async () => {
		let describes = 0;
		const r = rig({
			store: {
				describe: async () => {
					if (describes++ === 0) throw new Error('down');
					return { etag: '1', bytes: 0 };
				},
				update: async (ops) => {
					r.updates.push(ops);
					return 'ok';
				},
				list: () => (async function* () {})()
			}
		});
		r.p.queue([put('a')]);
		await r.p.idle();
		expect(describes).toBe(2);
		expect(r.updates).toEqual([[put('a')]]);
		expect(r.waits.some((ms) => ms > 0)).toBe(true);
	});

	it('without a wait of its own, waits on its own timer before it asks for a taken lease again', async () => {
		vi.useFakeTimers({
			toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance']
		});
		const r = rig({ wait: undefined });
		r.take_lease_as('another');
		r.p.queue([put('a')]);
		await vi.advanceTimersByTimeAsync(PUBLISH_ATTEMPT_MS / 3 - 1);
		expect(r.lease_calls).toHaveLength(1);
		r.take_lease_as(null);
		await vi.advanceTimersByTimeAsync(1);
		expect(r.lease_calls).toHaveLength(2);
		await vi.advanceTimersByTimeAsync(10);
		expect(r.kv.get('a')).toBe('v');
	});

	it('once its owner closed, settles idle() and sends nothing more, even while it waited on its own timer', async () => {
		const owner = scope();
		const r = rig({ wait: undefined, owner });
		r.take_lease_as('another');
		r.p.queue([put('a')]);
		await new Promise((done) => setTimeout(done, 0));
		owner.close();
		r.take_lease_as(null);
		const settled = await Promise.race([
			r.p.idle().then(() => 'idle'),
			new Promise((done) => setTimeout(() => done('still waiting'), 50))
		]);
		expect(settled).toBe('idle');
		expect(r.updates).toEqual([]);
	});
});
