import { describe, expect, it, vi } from 'vitest';

// Two copies of core in one process (core's source and a plugin's `@ogygia/core`, or two installed
// versions) share the process-wide slots. A read inside one copy's traced render must land on that
// render whichever copy loaded last: a read it misses is a per-visitor render kept for everyone
// (cdn-matrix: "a private maxAge hole", one visitor got another's cart).
describe('the read trace across two copies of core', () => {
	it('a read inside a traced render is seen when a second copy of core has loaded', async () => {
		const first = await import('../src/server/read-trace.ts');
		const reads = await import('../src/plugin/reads.ts');
		vi.resetModules();
		// (a second copy: its module runs again, against the same process-wide slots)
		await import('../src/server/read-trace.ts');
		const traced = first.trace_reads(() => reads.open_reads());
		expect(traced.value).toBe(traced.reads);
	});

	it('work the first copy runs unobserved stays quiet when a second copy has loaded', async () => {
		vi.resetModules();
		const first = await import('../src/server/read-trace.ts');
		const reads = await import('../src/plugin/reads.ts');
		vi.resetModules();
		await import('../src/server/read-trace.ts');
		const request_reads = first.trace_reads(() => null).reads;
		const traced = first.trace_reads(() =>
			first.unobserved(() => reads.note_vary(request_reads, 'cookie:who', 'carol'))
		);
		expect(traced.reads.varies.size).toBe(0);
	});
});
