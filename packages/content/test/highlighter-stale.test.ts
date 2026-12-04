import { expect, it, vi } from 'vitest';

const asked = vi.hoisted(() => ({ count: 0 }));

vi.mock('@ogygia/machine', async (importOriginal) => {
	const m = await importOriginal<typeof import('@ogygia/machine')>();
	const stale_get = async () => {
		if (++asked.count > 3) throw new Error('the highlighter flights were asked again after STALE');
		return m.STALE;
	};
	const stale_when_highlighters = <M extends typeof m.flights>(maker: M): M => {
		const make =
			<P extends { name?: string }>(made: (options: P) => unknown) =>
			(options: P): unknown =>
				options.name === 'code highlighters' ? { get: stale_get } : made(options);
		return Object.assign(make(maker), maker, { keyed: () => make(maker.keyed<object>()) });
	};
	return {
		...m,
		flights: stale_when_highlighters(m.flights),
		trustedFlights: stale_when_highlighters(m.trustedFlights)
	};
});

const { get_highlighter, configure_highlight } = await import('../src/markdown/highlight.ts');

it('a highlighter flight that answers STALE starts the highlighter once, never asking again', async () => {
	const h = await get_highlighter(configure_highlight());
	expect(typeof h.marked).toBe('function');
	expect(asked.count).toBe(1);
}, 60_000);
