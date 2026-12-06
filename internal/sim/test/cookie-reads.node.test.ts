import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { noting_reads, read_nothing, reads_of_request, WATCH_KEY } from '../src/cookie-reads.ts';

function event(cookie: string | null) {
	const request = new Request(
		'https://app.test/p',
		cookie === null ? {} : { headers: { cookie, accept: 'text/html' } }
	);
	return {
		request,
		cookies: { get: (name: string) => name, getAll: () => [{ name: 'a', value: '1' }] }
	};
}

const watch = (e: ReturnType<typeof event>): void =>
	(globalThis as unknown as Record<string, (e: unknown) => void>)[WATCH_KEY](e);

async function reads_of(cookie: string | null, render: (e: ReturnType<typeof event>) => void) {
	const e = event(cookie);
	await noting_reads(e.request, async () => {
		watch(e);
		render(e);
	});
	return reads_of_request(e.request)!;
}

describe("a render's cookie reads", () => {
	it('name each cookie it gets', async () => {
		const reads = await reads_of('a=1', (e) => e.cookies.get('hl_locale'));
		expect([...reads.names]).toEqual(['hl_locale']);
		expect(reads.all).toBe(false);
	});

	it('are every cookie when it gets them all', async () => {
		const reads = await reads_of('a=1', (e) => e.cookies.getAll());
		expect(reads.all).toBe(true);
	});

	it('are every cookie when it reads the cookie header', async () => {
		expect((await reads_of('a=1', (e) => e.request.headers.get('Cookie'))).all).toBe(true);
		expect((await reads_of('a=1', (e) => e.request.headers.has('cookie'))).all).toBe(true);
		expect((await reads_of('a=1', (e) => e.request.headers.get('accept'))).all).toBe(false);
	});

	it('are every cookie when it reads all the headers while a cookie is there', async () => {
		expect((await reads_of('a=1', (e) => [...e.request.headers])).all).toBe(true);
		expect((await reads_of('a=1', (e) => [...e.request.headers.entries()])).all).toBe(true);
		expect((await reads_of(null, (e) => [...e.request.headers])).all).toBe(false);
	});

	it('count a read made after the answer returned, while its body streams', async () => {
		const e = event('a=1');
		let later!: Promise<void>;
		await noting_reads(e.request, async () => {
			watch(e);
			later = new Promise((done) => setTimeout(() => (e.cookies.get('late'), done()), 1));
		});
		await later;
		expect([...reads_of_request(e.request)!.names]).toEqual(['late']);
	});

	it('are unknown when the app never hands its event over', async () => {
		const e = event('a=1');
		await noting_reads(e.request, async () => e.cookies.get('session'));
		const reads = reads_of_request(e.request)!;
		expect(reads.watched).toBe(false);
		expect(reads.personal('session=a', 'session=b')).toBe(true);
	});

	it('are none for a file the server sends as it is', async () => {
		const e = event('a=1');
		await noting_reads(e.request, async () => read_nothing());
		expect(reads_of_request(e.request)!.personal('', 'a=1')).toBe(false);
	});

	it("are handed over by each simulated app's first handle", () => {
		for (const hooks of [
			'../../../apps/palaestra/src/hooks.server.ts',
			'../../../apps/sim-gen/src/hooks.server.ts',
			'../src/builds.ts'
		]) {
			const text = readFileSync(fileURLToPath(new URL(hooks, import.meta.url)), 'utf8');
			expect(text).toContain(`${WATCH_KEY}?.(event)`);
			expect(text).toMatch(/sequence\(\s*sim_cookie_reads,/);
		}
	});
});
