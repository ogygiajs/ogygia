/**
 * The region render cache over the vary store (postrender spec §29.7): a render that read a keyed
 * vary is kept once per value of it, and a call is served only the render of its own value. A
 * render notes its read on its own read set (`vary`), keyed as the app's owner registry says.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { open_reads, set_vary_keyed } from '../src/plugin/reads.ts';
import { inRequest } from '../src/plugin/testing.ts';
import { region_cache, render_cache_key } from '../src/server/render-cache.ts';
import { vary_stores } from '../src/server/vary-store.ts';

/** A cache whose `hero` vary its owner recomputes from the request's `x-hero` header. */
function keyed() {
	const stores = vary_stores({
		owner: (name) =>
			name === 'hero'
				? {
						prefix: 'hero',
						recompute: (request: Request) => request.headers.get('x-hero') ?? undefined
					}
				: undefined,
		build: () => 'b1',
		wait_until: () => null
	});
	return { stores, cache: region_cache(stores) };
}
let open: ReturnType<typeof keyed>[] = [];
// (the owner registry of an app whose `hero` owner recomputes it)
beforeEach(() => set_vary_keyed((name) => name === 'hero'));
afterEach(() => {
	for (const { stores } of open) stores.scope.close();
	open = [];
	set_vary_keyed(null);
});

/** The render's read of the keyed vary `name`, noted in its own read set. */
function read_vary(name: string, value: string): void {
	const reads = open_reads();
	if (reads === undefined) throw new Error('a render runs in a read set of its own');
	reads.vary(name, value);
}

const visit = (hero: string): Request =>
	new Request('https://app.test/_ogygia/region', { headers: { 'x-hero': hero } });

describe('the region render cache keyed by a vary', () => {
	it('a render that read a keyed vary is kept once per value, and each value is served its own', async () => {
		const t = keyed();
		open.push(t);
		const key = render_cache_key('hero', '{}', '');
		let renders = 0;
		const body = (hero: string) => () => {
			renders++;
			read_vary('hero', hero);
			return `<p>${hero} ${renders}</p>`;
		};
		const call = (hero: string, told: string[]) =>
			inRequest({ request: visit(hero) }, () =>
				t.cache.render(body(hero), { key, ttl: 60 }, (o) => told.push(o))
			);
		const told: string[] = [];
		expect(await call('a', told)).toBe('<p>a 1</p>');
		expect(await call('a', told)).toBe('<p>a 1</p>');
		expect(await call('b', told)).toBe('<p>b 2</p>');
		expect(await call('b', told)).toBe('<p>b 2</p>');
		expect(await call('a', told)).toBe('<p>a 1</p>');
		expect(renders).toBe(2);
		expect(told).toEqual(['miss', 'hit', 'miss', 'hit', 'hit']);
	});

	it('a call of another value that joined a keyed render renders its own, never the other value’s', async () => {
		const t = keyed();
		open.push(t);
		const key = render_cache_key('hero', '{}', '');
		let renders = 0;
		const gate = Promise.withResolvers<void>();
		const body = (hero: string) => async () => {
			renders++;
			read_vary('hero', hero);
			await gate.promise;
			return `<p>${hero}</p>`;
		};
		const a = inRequest({ request: visit('a') }, () => t.cache.render(body('a'), { key, ttl: 60 }));
		const b = inRequest({ request: visit('b') }, () => t.cache.render(body('b'), { key, ttl: 60 }));
		gate.resolve();
		expect(await Promise.all([a, b])).toEqual(['<p>a</p>', '<p>b</p>']);
		expect(renders).toBe(2);
	});

	it('a render that read a vary per visitor is not kept, for any value', async () => {
		const t = keyed();
		open.push(t);
		const key = render_cache_key('hero', '{}', '');
		let renders = 0;
		const body = () => {
			renders++;
			read_vary('hero', 'a');
			open_reads()?.vary('flag:hero');
			return '<p>mine</p>';
		};
		const told: string[] = [];
		for (let i = 0; i < 2; i++)
			await inRequest({ request: visit('a') }, () =>
				t.cache.render(body, { key, ttl: 60 }, (o) => told.push(o))
			);
		expect(renders).toBe(2);
		expect(told).toEqual(['none', 'none']);
	});
});
