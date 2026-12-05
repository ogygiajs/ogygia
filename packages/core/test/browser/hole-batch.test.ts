// Holes that start fetching in the same task go out as ONE batch POST (runtime/frame-nav.ts
// `join_batch`); a lone hole does not (one whose request the page's head started: early-holes.test.ts).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { lifeOf } from '@ogygia/machine';
import { join_batch, send_batches } from '../../src/runtime/frame-nav.ts';
import { _reset, ensure, peek } from '../_frames.ts';
import { frameAddress } from '../../src/frame.ts';
import { build_parcel, done_parcel } from '../../src/server/stream-regions.ts';
import { install as install_frames } from '../../src/runtime/frames.ts';
import { link_boot } from '../../src/runtime/boot-link.ts';
import { L_FRAMES_STREAM } from '../../src/runtime/boot-link-index.ts';
import { scope } from '@ogygia/machine';

// (the address is the call — id + props — so each hole gets its own props)
const ep = (sig: string) => `/__ogygia__?id=aaaaaaaaaaaa&props=${sig}&exp=9999999999&sig=${sig}`;

function stub_batch(answer: (calls: string[]) => string) {
	const posts: string[][] = [];
	const spy = vi.spyOn(window, 'fetch').mockImplementation(async (_url, init) => {
		const calls = JSON.parse(String(init?.body)) as string[];
		posts.push(calls);
		await new Promise((r) => setTimeout(r, 20)); // (a network: the holes join before it answers)
		return new Response(answer(calls), { status: 200, headers: { 'content-type': 'text/html' } });
	});
	return { posts, spy };
}

afterEach(() => {
	vi.restoreAllMocks();
	_reset();
});

describe('join_batch', () => {
	it('two holes in one task: one POST, and each fetch joins it', async () => {
		const { posts } = stub_batch(
			(calls) =>
				`${calls
					.map((c) =>
						build_parcel(
							new URL(c, location.href).searchParams.get('sig')!,
							`<p>${c.slice(-1)}</p>`
						)
					)
					.join('')}${done_parcel()}`
		);
		const own = vi.fn(async () => 'own');
		await Promise.all([join_batch(ep('s1')), join_batch(ep('s2'))]);
		const [a, b] = await Promise.all([
			ensure(frameAddress(ep('s1')), own),
			ensure(frameAddress(ep('s2')), own)
		]);
		expect(posts).toEqual([[ep('s1'), ep('s2')]]);
		expect(own).not.toHaveBeenCalled();
		expect([a, b]).toEqual(['<p>1</p>', '<p>2</p>']);
	});

	it('a lone hole goes on its own', async () => {
		const { posts } = stub_batch(() => done_parcel());
		await join_batch(ep('solo'));
		expect(posts).toEqual([]);
	});

	it("a plugin's holes (no region id) go on their own: only the islands endpoint answers a batch", async () => {
		const { posts } = stub_batch(() => done_parcel());
		const frag = (org: string) =>
			`/og/frag?peer=dash&kind=widget&search=org%3D${org}&exp=9&sig=${org}`;
		await Promise.all([join_batch(frag('a')), join_batch(frag('b')), join_batch(ep('s1'))]);
		expect(posts).toEqual([]);
	});

	it('holes of two endpoint paths never share a batch: each path gets its own', async () => {
		const urls: string[] = [];
		const { posts } = stub_batch(() => done_parcel());
		vi.mocked(window.fetch).mockImplementation(async (url, init) => {
			urls.push(String(url));
			posts.push(JSON.parse(String(init?.body)) as string[]);
			return new Response(done_parcel(), { status: 200 });
		});
		const at = (base: string, sig: string) => base + ep(sig);
		await Promise.all(
			[at('/a', 'a1'), at('/b', 'b1'), at('/a', 'a2'), at('/b', 'b2')].map((e) => join_batch(e))
		);
		expect(urls.sort()).toEqual(['/a/__ogygia__', '/b/__ogygia__']);
		expect(posts.map((p) => p.length)).toEqual([2, 2]);
	});

	it('a navigation’s batch, with a peer widget first: no POST to the widget’s path, region calls to theirs (#987)', async () => {
		const urls: string[] = [];
		const posts: string[][] = [];
		vi.spyOn(window, 'fetch').mockImplementation(async (url, init) => {
			urls.push(String(url));
			posts.push(JSON.parse(String(init?.body)) as string[]);
			return new Response(done_parcel(), { status: 200 });
		});
		install_frames();
		const frag = `/og/frag?peer=dash&kind=widget&search=org%3D1&exp=9&sig=w1`;
		// (what router-nav's batch_regions hands the frames feature: every load hole of the next page)
		await link_boot()[L_FRAMES_STREAM]!([frag, ep('n1'), ep('n2')], lifeOf(scope()), location.href);
		expect(urls).toEqual(['/__ogygia__']);
		expect(posts).toEqual([[ep('n1'), ep('n2')]]);
	});

	it('a frame the batch did not carry: the joined fetch runs its own', async () => {
		stub_batch(() => done_parcel());
		await Promise.all([join_batch(ep('m1')), join_batch(ep('m2'))]);
		const own = vi.fn(async () => 'own');
		expect(await ensure(frameAddress(ep('m1')), own)).toBe('own');
		expect(own).toHaveBeenCalledTimes(1);
		expect(peek(frameAddress(ep('m1')))?.html).toBe('own');
	});
});

describe('a batch two pages want', () => {
	it("a batch a navigation leaves the next page's holes to goes on after the page that sent it ends, and no hole asks again (#2535)", async () => {
		let answer!: () => void;
		const gate = new Promise<void>((r) => (answer = r));
		const posts: string[][] = [];
		vi.spyOn(window, 'fetch').mockImplementation(async (_url, init) => {
			const calls = JSON.parse(String(init?.body)) as string[];
			posts.push(calls);
			await gate;
			return new Response(
				`${calls
					.map((c) =>
						build_parcel(
							new URL(c, location.href).searchParams.get('sig')!,
							`<p>${c.slice(-1)}</p>`
						)
					)
					.join('')}${done_parcel()}`,
				{ status: 200, headers: { 'content-type': 'text/html' } }
			);
		});
		const left = scope();
		const next = scope();
		const holes = [ep('s1'), ep('s2')];
		const sent = send_batches(holes, 'page', lifeOf(left), location.href);
		await vi.waitFor(() => expect(posts).toHaveLength(1));
		void send_batches(holes, 'nav', lifeOf(next), location.href);
		left.close();
		answer();
		await sent;
		const own = vi.fn(async () => 'own');
		const got = await Promise.all(holes.map((h) => ensure(frameAddress(h), own)));
		expect(posts).toHaveLength(1);
		expect(own).not.toHaveBeenCalled();
		expect(got).toEqual(['<p>1</p>', '<p>2</p>']);
		next.close();
	});
});
