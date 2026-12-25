// The client certificates the targets' checks read (§10.3): a pin no CDN presents, and a
// certificate near its expiry, are said.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { postrender } from '../src/postrender.ts';
import { memory } from '../src/backends/memory.ts';
import { mtls } from '../src/mtls.ts';
import { EDGE_CERT_WARN_DAYS } from '../src/defaults.ts';
import type { Bus, EdgeCheck, EdgeTarget } from '../src/types.ts';
import { app } from './harness.ts';

const T0 = Date.UTC(2026, 0, 1);
const DAY = 86_400_000;
const PIN = 'ab'.repeat(32);
const LEFT_OVER = 'cd'.repeat(32);
const idle = async (n = 5) => {
	for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
};

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(T0);
});
afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

const bus: Bus = { publish: async () => {}, subscribe() {} };
const target = (check: EdgeCheck): EdgeTarget =>
	({
		name: 'edge',
		caps: {
			nodes: 'put',
			tags: { header: 'cache-tag', max: 100, maxTagBytes: 1024, maxHeaderBytes: 16_000 },
			purge: { perCall: 100, perSecond: 100, latencyMs: 1 },
			maxFillMs: 1000,
			freshness: 'cache-control',
			stale: { sie: true, swr: 'none' },
			esi: 'none',
			views: 'log',
			prefixPurge: false
		},
		grant: () => ({}),
		purge: async () => {},
		check: async () => check
	}) as EdgeTarget;

async function said(check: EdgeCheck, pins: string[]): Promise<string[]> {
	const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
	const a = app({
		postrender: postrender({
			backend: memory({ maxBytes: 1 << 20 }),
			bus,
			edges: [target(check)],
			edgeOrigin: mtls({ pins, via: { header: 'x-cert', format: 'sha256-hex' } })
		})
	});
	await a.serve('/p');
	await idle();
	return warn.mock.calls.map((c) => c.map(String).join(' '));
}

describe('edge certificates', () => {
	it('a pin no CDN presents is said, and proves nothing', async () => {
		const lines = await said({ ok: true, certs: [{ pin: PIN, notAfter: T0 + 365 * DAY }] }, [
			PIN,
			LEFT_OVER
		]);
		expect(lines.filter((l) => l.includes('postrender_edge_pin_unused'))).toHaveLength(1);
		expect(lines.find((l) => l.includes('postrender_edge_pin_unused'))).toContain(LEFT_OVER);
		expect(lines.some((l) => l.includes('postrender_edge_cert_expiring'))).toBe(false);
	});

	it('a pin whose certificate expires within EDGE_CERT_WARN_DAYS is reported', async () => {
		const lines = await said(
			{ ok: true, certs: [{ pin: PIN, notAfter: T0 + (EDGE_CERT_WARN_DAYS - 20) * DAY }] },
			[PIN]
		);
		const expiring = lines.filter((l) => l.includes('postrender_edge_cert_expiring'));
		expect(expiring).toHaveLength(1);
		expect(expiring[0]).toContain(`${EDGE_CERT_WARN_DAYS - 20} days`);
		expect(lines.some((l) => l.includes('postrender_edge_pin_unused'))).toBe(false);
	});

	it('a target that reads no certificate (a checklist) never makes a pin unused', async () => {
		const lines = await said({ ok: true, detail: 'checklist' }, [PIN]);
		expect(lines.some((l) => l.includes('postrender_edge_pin_unused'))).toBe(false);
	});
});
