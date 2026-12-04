import { expect, it, vi } from 'vitest';
import { inspectRegions } from '../src/inspect/index.ts';

vi.mock('../src/region/transform.ts', async (actual) => {
	const real = await actual<typeof import('../src/region/transform.ts')>();
	return {
		...real,
		transformHost: (...args: Parameters<typeof real.transformHost>) => {
			if (!args[2].ssr) throw Object.assign(new Error('client leg refused'), { code: 'x_client' });
			return real.transformHost(...args);
		}
	};
});

it('inspectRegions: an error only the client leg raises comes back with leg client, and the server code kept', () => {
	const r = inspectRegions(
		"<script>import W from './W.svelte' with { wake: 'load' }</script><W />"
	);
	expect(r.ok).toBe(false);
	expect(r.error).toEqual({ leg: 'client', code: 'x_client', message: 'client leg refused' });
	expect(r.code).toEqual(expect.any(String));
	expect(r.regions[0].kind).toBe('hydrate');
});
