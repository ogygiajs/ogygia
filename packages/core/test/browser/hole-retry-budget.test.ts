// A PAGE'S HOLES SHARE ONE RETRY BUDGET (#2371). When the region endpoint fails for every hole at
// once (an outage), each hole trying again on its own multiplies the load on a server that is
// already down. The page's retries are capped by the budget `region_fetch` names; a hole failing
// alone keeps its tries.
import { afterEach, expect, test, vi } from 'vitest';
import { clock } from '@ogygia/machine';
import { build_parcel, done_parcel } from '../../src/server/stream-regions.ts';
import { bootDev } from '../../src/runtime/full.ts';
import { _reset } from '../../src/runtime/frame-store.ts';
import { runtime_session } from '../../src/runtime/session.ts';

const ep = (id: string) => `/__ogygia__?id=${id}&props=W3t9XQ&exp=9999999999&sig=stub`;
const hole = (endpoint: string) =>
	`<ogygia-region render="defer" when="load" endpoint="${endpoint}"><p data-fallback>loading</p></ogygia-region>`;
const tick = (ms = 50) => new Promise((r) => setTimeout(r, ms));

const real_fetch = window.fetch;
afterEach(() => {
	window.fetch = real_fetch;
	vi.restoreAllMocks();
	document.body.innerHTML = '';
	_reset();
	runtime_session.reset();
});

test('ten regions failing at once send at most twelve requests', async () => {
	let requests = 0;
	window.fetch = async () => {
		requests++;
		return new Response('down', { status: 500 });
	};
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	document.body.innerHTML = Array.from({ length: 10 }, (_, i) =>
		hole(ep(`budget${String(i).padStart(6, '0')}`))
	).join('');
	bootDev();
	await tick(2_500);
	expect(requests).toBeLessThanOrEqual(12);
});

test('ten regions that each ask alone, failing at once, send at most twelve requests', async () => {
	let requests = 0;
	window.fetch = async () => {
		requests++;
		return new Response('down', { status: 500 });
	};
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	document.body.innerHTML = Array.from({ length: 10 }, (_, i) =>
		hole(ep(`budgetttl${String(i).padStart(3, '0')}`).replace('&exp=', '&ttl=60&exp='))
	).join('');
	bootDev();
	await tick(2_500);
	expect(requests).toBeLessThanOrEqual(12);
});

test('ten regions failing for good say each failed request once', async () => {
	let requests = 0;
	window.fetch = async () => {
		requests++;
		return new Response('down', { status: 500 });
	};
	const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
	document.body.innerHTML = Array.from({ length: 10 }, (_, i) => hole(own(i, true))).join('');
	bootDev();
	await tick(2_500);
	const said = warned.mock.calls.filter((c) => String(c[0]).includes('region_fetch_failed'));
	expect(said.length).toBe(requests);
});

test('a region failing alone still gets every try its policy gives', async () => {
	let requests = 0;
	window.fetch = async () => {
		requests++;
		return new Response('down', { status: 500 });
	};
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	document.body.innerHTML = hole(ep('budgetalone1'));
	bootDev();
	await tick(2_500);
	expect(requests).toBe(3);
});

const own = (i: number, ttl = false) =>
	`/__ogygia__?id=fill${String(i).padStart(8, '0')}&props=W3t9XQ${ttl ? '&ttl=60' : ''}&exp=9999999999&sig=s${i}`;

/** A server that answers `down(request)` (a status to fail with, or null to serve), else serves
 *  every hole, `slow` ms later: a batch POST as parcels, a hole's own GET as its HTML. */
function stub_server(
	down: (request: number) => { status: number; headers?: HeadersInit } | null,
	slow = 0
) {
	const sent = { requests: 0, posts: 0 };
	window.fetch = async (input, init) => {
		const failing = down(++sent.requests);
		if (init?.method === 'POST') sent.posts++;
		if (failing) return new Response('down', failing);
		if (slow > 0) await tick(slow);
		if (init?.method !== 'POST')
			return new Response(`<p data-answer>${String(input)}</p>`, {
				status: 200,
				headers: { 'content-type': 'text/html' }
			});
		const calls = JSON.parse(String(init.body)) as string[];
		const body = calls
			.map((c) =>
				build_parcel(new URL(c, location.href).searchParams.get('sig')!, `<p data-answer>${c}</p>`)
			)
			.join('');
		return new Response(body + done_parcel(), {
			status: 200,
			headers: { 'content-type': 'text/html' }
		});
	};
	return sent;
}

const filled = () => document.querySelectorAll('ogygia-region [data-answer]').length;

test('ten regions whose batch got one 503 all fill on the retry, as one batch', async () => {
	const sent = stub_server((n) => (n === 1 ? { status: 503 } : null));
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	document.body.innerHTML = Array.from({ length: 10 }, (_, i) => hole(own(i))).join('');
	bootDev();
	await expect.poll(filled, { timeout: 3_000 }).toBe(10);
	await tick(1_500);
	expect(filled()).toBe(10);
	expect(sent).toEqual({ requests: 2, posts: 2 });
});

test('ten regions whose server restarted for 400 ms all fill, in at most three batches', async () => {
	const until = clock.mono() + 400;
	const sent = stub_server(() => (clock.mono() < until ? { status: 502 } : null));
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	document.body.innerHTML = Array.from({ length: 10 }, (_, i) => hole(own(i))).join('');
	bootDev();
	await expect.poll(filled, { timeout: 4_000 }).toBe(10);
	expect(sent.requests).toBeLessThanOrEqual(3);
	expect(sent.posts).toBe(sent.requests);
});

test('ten regions that each ask alone all fill after their server restarted for 400 ms', async () => {
	const until = clock.mono() + 400;
	const sent = stub_server(() => (clock.mono() < until ? { status: 502 } : null));
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	document.body.innerHTML = Array.from({ length: 10 }, (_, i) => hole(own(i, true))).join('');
	bootDev();
	await expect.poll(filled, { timeout: 4_000 }).toBe(10);
	expect(sent.requests, 'ten first asks, a try or two for all, then the rest').toBeLessThanOrEqual(
		22
	);
});

test('ten regions that each ask alone all fill when their restarted server takes 1.5 s to answer', async () => {
	const until = clock.mono() + 300;
	stub_server(() => (clock.mono() < until ? { status: 502 } : null), 1_500);
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	document.body.innerHTML = Array.from({ length: 10 }, (_, i) => hole(own(i, true))).join('');
	bootDev();
	await expect.poll(filled, { timeout: 8_000 }).toBe(10);
});

test('five batched and five lone regions all fill when their restarted server takes 1.5 s to answer', async () => {
	const until = clock.mono() + 300;
	stub_server(() => (clock.mono() < until ? { status: 502 } : null), 1_500);
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	document.body.innerHTML = Array.from({ length: 10 }, (_, i) => hole(own(i, i % 2 === 0))).join(
		''
	);
	bootDev();
	await expect.poll(filled, { timeout: 8_000 }).toBe(10);
});

test('ten regions failing for good beside one that answers late send at most twelve requests', async () => {
	let broken = 0;
	window.fetch = async (input) => {
		if (String(input).includes('fill00000099')) {
			await tick(700);
			return new Response('<p data-answer>works</p>', {
				status: 200,
				headers: { 'content-type': 'text/html' }
			});
		}
		broken++;
		return new Response('down', { status: 500 });
	};
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	document.body.innerHTML = [...Array.from({ length: 10 }, (_, i) => own(i, true)), own(99, true)]
		.map(hole)
		.join('');
	bootDev();
	await expect.poll(filled, { timeout: 3_000 }).toBe(1);
	await tick(3_000);
	expect(broken).toBeLessThanOrEqual(12);
});

test('ten regions on a server that fails every other request send at most twenty requests, and eight fill', async () => {
	const sent = stub_server((n) => (n % 2 === 1 ? { status: 503 } : null));
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	document.body.innerHTML = Array.from({ length: 10 }, (_, i) => hole(own(i, true))).join('');
	bootDev();
	await tick(4_000);
	expect(sent.requests).toBeLessThanOrEqual(20);
	expect(filled(), "two are given up once the page's own two tries failed").toBe(8);
});

test('a region that fails alone minutes after an outage still gets every try its policy gives', async () => {
	let requests = 0;
	window.fetch = async () => {
		requests++;
		return new Response('down', { status: 500 });
	};
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	document.body.innerHTML = Array.from({ length: 10 }, (_, i) => hole(own(i))).join('');
	bootDev();
	await tick(2_500);
	const outage = requests;
	const later = clock.mono() + 5 * 60_000;
	vi.spyOn(clock, 'mono').mockImplementation(() => later);
	document.body.insertAdjacentHTML('beforeend', hole(own(99, true)));
	await tick(2_500);
	expect(requests - outage).toBe(3);
});

const seen_hole = (endpoint: string) =>
	`<ogygia-region render="defer" when="visible" endpoint="${endpoint}"><p data-fallback>loading</p></ogygia-region>`;

const frames = (n = 3) =>
	new Promise<void>((done) => {
		const next = () => (--n > 0 ? requestAnimationFrame(next) : done());
		requestAnimationFrame(next);
	});

/** Fake time passes `ms` in steps, with real frames between, so the page's scroll is seen. */
async function pass_seen(ms: number, step = 250): Promise<void> {
	for (let t = 0; t < ms; t += step) {
		await vi.advanceTimersByTimeAsync(step);
		await frames();
	}
}

test('three regions that wait to be seen, failing once and scrolled away, all fill once seen again', async () => {
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
	try {
		const sent = stub_server((n) => (n <= 3 ? { status: 500 } : null));
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		document.body.innerHTML =
			'<div id="away"></div>' + [0, 1, 2].map((i) => seen_hole(own(i, true))).join('');
		bootDev();
		for (let i = 0; i < 40 && sent.requests < 3; i++) await pass_seen(10, 10);
		expect(sent.requests, 'each region asked once, in view').toBe(3);
		document.getElementById('away')!.style.height = '300vh';
		await pass_seen(40_000, 1_000);
		document.getElementById('away')!.style.height = '0';
		await pass_seen(3_000);
		expect(filled(), 'every region seen again filled').toBe(3);
		expect(sent.requests).toBeLessThanOrEqual(6);
	} finally {
		vi.useRealTimers();
	}
});

test('ten regions the server rate-limited wait out its window together, and all fill', async () => {
	const until = clock.mono() + 1_000;
	const sent = stub_server(() =>
		clock.mono() < until ? { status: 429, headers: { 'retry-after': '1' } } : null
	);
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	document.body.innerHTML = Array.from({ length: 10 }, (_, i) => hole(own(i))).join('');
	bootDev();
	await expect.poll(filled, { timeout: 4_000 }).toBe(10);
	expect(sent.requests, 'the batch, then its retry after the window').toBe(2);
});
