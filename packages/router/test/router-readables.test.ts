// Gates and page slots are `Readable`s (core's one protocol for "a value read for a request"), and
// every one is awaited: a gate is read when its route matches and only then, a slot after the
// branch's loads, each with the request's `c`.
import { describe, expect, it } from 'vitest';
import { readable, READ, type Readable } from '@ogygia/core/server';
import { page, routes, when } from '../src/index.ts';
import Shown from './fixtures/Shown.svelte';
import Other from './fixtures/Other.svelte';

const req = (path: string) => new Request(`http://x${path}`);
const later = <T>(v: T) => new Promise<T>((r) => setTimeout(() => r(v), 1));

/** A `Readable<boolean>` that answers from the request's query, counting its reads. */
function gate_on(param: string): Readable<boolean> & { reads: number } {
	const g = {
		reads: 0,
		[READ]: async (c: { request: Request }) => {
			g.reads++;
			return later(new URL(c.request.url).searchParams.has(param));
		}
	};
	return g;
}

describe('when(): a gate is awaited', () => {
	it('a Readable<boolean> gate opens and closes the route', async () => {
		const app = routes({ '/g': when(gate_on('on'), { GET: (c) => c.json({ ok: 1 }) }) });
		expect(await app.fetch(req('/g'))).toBeNull();
		const on = await app.fetch(req('/g?on'));
		expect(on!.status).toBe(200);
		expect(await on!.json()).toEqual({ ok: 1 });
	});

	it('an async predicate is awaited', async () => {
		const app = routes({
			'/g': when(async (c) => later(c.url.searchParams.has('yes')), { GET: (c) => c.json({}) })
		});
		expect(await app.fetch(req('/g'))).toBeNull();
		expect((await app.fetch(req('/g?yes')))!.status).toBe(200);
	});

	it('a closed gate under an owned base is a 404', async () => {
		const app = routes({ '/p': when(gate_on('on'), page(Shown)) }, { base: '/app' });
		expect((await app.fetch(req('/app/p')))!.status).toBe(404);
	});

	it('a gate is read only when its own route matches', async () => {
		const gate = gate_on('on');
		const app = routes({
			'/gated': when(gate, { GET: (c) => c.json({}) }),
			'/open': { GET: (c) => c.json({}) }
		});
		await app.fetch(req('/open?on'));
		expect(gate.reads).toBe(0);
		await app.fetch(req('/gated?on'));
		expect(gate.reads).toBe(1);
	});
});

describe('page(): a Readable slot is awaited after the loads', () => {
	it('renders the component the Readable gives for the request', async () => {
		const slot = readable(async (e) =>
			later(new URL(e.request.url).searchParams.has('other') ? Other : Shown)
		);
		const app = routes({ '/p': page(slot) });
		const shown = await (await app.fetch(req('/p')))!.text();
		const other = await (await app.fetch(req('/p?other')))!.text();
		expect(shown).toContain('data-shown');
		expect(other).toContain('data-other');
	});

	it('is read after every load of the branch has run', async () => {
		const order: string[] = [];
		const slot = readable(() => {
			order.push('slot');
			return Shown;
		});
		const app = routes({
			'/p': page(slot, {
				load: async () => {
					await later(0);
					order.push('load');
					return {};
				}
			})
		});
		await (await app.fetch(req('/p')))!.text();
		expect(order).toEqual(['load', 'slot']);
	});
});
