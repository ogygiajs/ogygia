// What the page store needs of core (§25): the store's build, owner inputs for a refresh, holes
// through the store's stages, and the persist lines known before the store keeps a render.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ownerHandle } from '../../core/src/plugin/owners.ts';
import { facts_of } from '../../core/src/plugin/facts.ts';
import type { VaryOwner } from '../../core/src/plugin/vary.ts';
import { postrender, type PostrenderTrace } from '../src/postrender.ts';
import { memory } from '../src/backends/memory.ts';
import { app, html_page, type FakeEvent } from './harness.ts';

const T0 = Date.UTC(2026, 0, 1);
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

/** An owner of `x:v`, read from the request's `x-v` header, that can rebuild it. */
const header_owner = (o: Partial<VaryOwner> = {}): VaryOwner => ({
	prefix: 'x:',
	recompute: (request) => request.headers.get('x-v') ?? undefined,
	inputs: (_name, value) => ({ headers: { 'x-v': value } }),
	...o
});

const reads_v = (event: FakeEvent, body: string) => {
	const v = event.request.headers.get('x-v');
	if (v !== null) facts_of(event.request).reads.vary('x:v', v);
	return html_page(`${body} v=${v}`);
};

describe('core seams of the page store', () => {
	it('a leaf is written for the app\u2019s build', async () => {
		const backend = memory({ maxBytes: 1 << 20 });
		const put = vi.spyOn(backend, 'put');
		const a = app({ postrender: postrender({ backend, header: true }) });
		await a.serve('/p');
		await idle();
		expect(put).toHaveBeenCalled();
		for (const [, entry] of put.mock.calls) expect(entry.build).toBe('test');
	});

	it('a stale leaf of a page that read a vary is refreshed with its owner\u2019s inputs', async () => {
		let n = 0;
		const a = app(
			{
				postrender: postrender({
					backend: memory({ maxBytes: 1 << 20 }),
					header: true,
					fresh: { ttl: 10, swr: 30 }
				}),
				vary: { owners: [ownerHandle(header_owner())] }
			},
			(event) => reads_v(event, `render ${++n}`)
		);
		await a.serve('/p', { headers: { 'x-v': 'one' } });
		await idle();
		vi.setSystemTime(T0 + 15_000);
		const stale = await a.serve('/p', { headers: { 'x-v': 'one' } });
		expect(stale.response.headers.get('x-ogygia-postrender')).toBe('stale-swr');
		await idle(20);
		expect(n).toBe(2);
		const fresh = await a.serve('/p', { headers: { 'x-v': 'one' } });
		expect(fresh.response.headers.get('x-ogygia-postrender')).toBe('hit');
		expect(fresh.body).toContain('render 2 v=one');
	});

	it('a hole request passes the page store\u2019s stages as a hole', async () => {
		const traces: PostrenderTrace[] = [];
		const a = app({
			postrender: postrender({
				backend: memory({ maxBytes: 1 << 20 }),
				header: true,
				observe: (t) => traces.push(t)
			})
		});
		const res = await a.serve('/__ogygia__?id=r1&props=e30&exp=1&sig=x');
		expect(res.response.status).toBe(403);
		expect(res.response.headers.get('x-ogygia-postrender')).toBe('refused:status');
		await idle();
		expect(traces.map((t) => t.resource.kind)).toEqual(['hole']);
	});

	it('an answer an owner persisted state on is refused as personal and not kept', async () => {
		let n = 0;
		const persisting: VaryOwner = {
			prefix: 'mine:',
			persist: () => [
				{ name: 'mine', value: '1', maxAge: 60, httpOnly: true, sameSite: 'lax', why: 'mint' }
			]
		};
		const a = app(
			{
				postrender: postrender({ backend: memory({ maxBytes: 1 << 20 }), header: true }),
				vary: { owners: [ownerHandle(persisting)] }
			},
			() => html_page(`render ${++n}`)
		);
		const first = await a.serve('/p');
		expect(first.response.headers.get('x-ogygia-postrender')).toBe('refused:personal');
		expect(first.response.headers.get('set-cookie')).toMatch(/^mine=1/);
		await idle();
		await a.serve('/p');
		expect(n).toBe(2);
	});
});
