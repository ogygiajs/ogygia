// A HOLE'S LIFE, AND ITS ISLAND'S WAKE, in a real browser: whatever brings a hole its answer (its own
// fetch, a twin's, a batch, a write at its address), a hydrating hole's island wakes once the answer
// is in; a kept fallback that later gets a real answer is no longer kept; a refetch that failed does
// not mark the next answer a refresh; every schedule a region arms is disarmed when it leaves; and a
// visitor's wake that failed is told so.
import { afterEach, beforeAll, beforeEach, expect, inject, test, vi } from 'vitest';
import { Downloads } from '@ogygia/tooling/vitest/downloads';
import { from_b64 } from './b64.ts';
import { said_codes, said_lines } from './said-lines.ts';
import { observe } from '@ogygia/machine';
import { bootDev } from '../../src/runtime/full.ts';
import { _reset, stamp, write } from '../_frames.ts';
import { frameAddress } from '../../src/frame.ts';
import { KEEP_FALLBACK_HTML } from '../../src/keep-fallback-marker.ts';
import { rig_gate, rig_on_call } from './fixtures/rig-hooks.ts';
import { turn_loading } from '../../src/runtime/schedule.ts';
import { hear, hear_none } from '../_hooks.ts';

const COUNTER = '/test/browser/fixtures/Counter.svelte';
const counter = () => from_b64(inject('counter_render_b64'));
const ep = (id: string, props = 'W3t9XQ') =>
	`/__ogygia__?id=${id}&props=${props}&exp=9999999999&sig=stub`;

const real_fetch = window.fetch;
const downloads = new Downloads();
beforeAll(async () => {
	await import(/* @vite-ignore */ COUNTER);
	await import('../../src/runtime/hydrate-core.ts');
}, 120_000);
beforeEach(() => {
	document.body.innerHTML = '';
});
afterEach(() => {
	window.fetch = real_fetch;
	vi.restoreAllMocks();
	document.body.innerHTML = '';
	_reset();
});

const html = (body: string) =>
	new Response(body, { status: 200, headers: { 'content-type': 'text/html' } });

/** A deferred client island: its answer swaps in, then its island wakes (`wake`). */
const interactive_hole = (endpoint: string, attrs = 'when="load" wake="load"') =>
	`<ogygia-region render="defer" ${attrs} entry="${COUNTER}" endpoint="${endpoint}"><p data-fallback>loading</p></ogygia-region>`;
const plain_hole = (endpoint: string) =>
	`<ogygia-region render="defer" when="load" endpoint="${endpoint}"><p data-fallback>loading</p></ogygia-region>`;

function insert(markup: string): HTMLElement[] {
	const box = document.createElement('div');
	box.innerHTML = markup;
	const regions = Array.from(box.querySelectorAll<HTMLElement>(':scope > ogygia-region'));
	document.body.append(...Array.from(box.childNodes));
	return regions;
}

const tick = (ms = 50) => new Promise((r) => setTimeout(r, ms));

test('a hole its twin answers while it waits to retry still wakes its island', async () => {
	const E = ep('life00000001');
	let calls = 0;
	window.fetch = async () => (++calls === 1 ? new Response('', { status: 500 }) : html(counter()));
	const [first] = insert(interactive_hole(E));
	bootDev();
	await expect.poll(() => calls, { timeout: 5_000 }).toBe(1);
	// its fetch failed and it waits to retry; the same call elsewhere on the page is answered
	insert(plain_hole(E));
	await expect.poll(() => first.querySelector('button') !== null, { timeout: 5_000 }).toBe(true);
	await expect
		.poll(() => first.hasAttribute('data-hydrated'), {
			timeout: 5_000,
			message: 'the island in the answer its twin brought woke'
		})
		.toBe(true);
});

test('a kept fallback that later gets a real answer is not kept any more, and its island wakes', async () => {
	const E = ep('life00000002');
	window.fetch = async () => new Response(null, { status: 204 });
	const [el] = insert(interactive_hole(E));
	bootDev();
	await expect.poll(() => el.hasAttribute('data-og-kept'), { timeout: 5_000 }).toBe(true);
	// a write at its address (a command that returned the region, a refresh) brings a real answer
	const a = frameAddress(E);
	write({ a, v: stamp(), html: counter() });
	await expect.poll(() => el.querySelector('button') !== null, { timeout: 5_000 }).toBe(true);
	expect(el.hasAttribute('data-og-kept'), 'no longer the kept fallback').toBe(false);
	expect(el.hasAttribute('data-revalidated'), 'its first answer, not a refresh').toBe(false);
	await expect
		.poll(() => el.hasAttribute('data-hydrated'), { timeout: 5_000, message: 'its island woke' })
		.toBe(true);
});

test('a hole answered, then told to keep its fallback twice, then answered again: each answer is a move of its own', async () => {
	const E = ep('life00000007');
	window.fetch = async () => html('<p data-answer>first</p>');
	const moves: string[] = [];
	const off = observe((name, from, to) => {
		if (name === 'hole-answer' && to) moves.push(`${from.kind} -> ${to.kind}`);
	});
	try {
		const [el] = insert(plain_hole(E));
		bootDev();
		await expect
			.poll(() => el.querySelector('[data-answer]') !== null, { timeout: 5_000 })
			.toBe(true);
		// (writes at its address: a command that returned the region, a refresh)
		const a = frameAddress(E);
		write({ a, v: stamp(), html: KEEP_FALLBACK_HTML });
		await expect.poll(() => el.hasAttribute('data-og-kept'), { timeout: 5_000 }).toBe(true);
		write({ a, v: stamp(), html: KEEP_FALLBACK_HTML });
		await expect.poll(() => moves.length, { timeout: 5_000 }).toBe(3);
		write({ a, v: stamp(), html: '<p data-answer>again</p>' });
		await expect.poll(() => el.textContent, { timeout: 5_000 }).toContain('again');
		expect(el.hasAttribute('data-og-kept'), 'no longer kept').toBe(false);
		expect(moves).toEqual([
			'none -> answered',
			'answered -> kept',
			'kept -> kept',
			'kept -> answered'
		]);
	} finally {
		off();
	}
});

test('a refetch that failed does not mark the hole’s first answer a refresh', async () => {
	// A static live region renders a hole; its next render re-mints the hole at a new address (new
	// props), and the hole refetches there. Both fetches are refused: the hole never had an answer.
	const E1 = ep('life00000003', 'cHJvcHMx');
	const E2 = ep('life00000003', 'cHJvcHMy');
	const calls: string[] = [];
	window.fetch = async (input) => {
		calls.push(String(input));
		return new Response('', { status: 403 });
	};
	const live = document.createElement('ogygia-region');
	live.setAttribute('live', '');
	document.body.append(live);
	bootDev();
	type Live = { applyLive(desc: Record<string, unknown>): Promise<void> };
	const tick_with = (endpoint: string) =>
		(live as unknown as Live).applyLive({
			id: 'life-live',
			module: '',
			props: {},
			html: plain_hole(endpoint),
			url: ep('life0000live')
		});
	await tick_with(E1);
	await expect.poll(() => calls.length, { timeout: 5_000 }).toBe(1);
	await tick_with(E2);
	await expect.poll(() => calls.length, { timeout: 5_000 }).toBe(2);
	expect(calls[1]).toContain('cHJvcHMy');
	await tick();
	const hole = live.querySelector('ogygia-region')!;
	// then its answer arrives at the new address: the hole's FIRST answer
	const a = frameAddress(E2);
	write({ a, v: stamp(), html: '<p data-testid="served">served</p>' });
	await expect
		.poll(() => hole.querySelector('[data-testid="served"]') !== null, { timeout: 5_000 })
		.toBe(true);
	expect(hole.hasAttribute('data-revalidated'), 'not a refresh: it had no answer before').toBe(
		false
	);
	expect(hole.hasAttribute('data-hydrated'), 'marked answered').toBe(true);
});

/** A live region whose ticks render a hole at the address of `endpoint`. */
function live_host(name: string) {
	const live = document.createElement('ogygia-region');
	live.setAttribute('live', '');
	document.body.append(live);
	type Live = { applyLive(desc: Record<string, unknown>): Promise<void> };
	return {
		hole: () => live.querySelector('ogygia-region')!,
		tick: (endpoint: string) =>
			(live as unknown as Live).applyLive({
				id: `${name}-live`,
				module: '',
				props: {},
				html: plain_hole(endpoint),
				url: ep(`${name}live`)
			})
	};
}

/** Every move of a hole's two machines, as `name: from -> to`, until `off()`. */
function hole_moves() {
	const moves: string[] = [];
	const off = observe((name, from, to) => {
		if ((name === 'hole' || name === 'hole-answer') && to)
			moves.push(`${name}: ${from.kind} -> ${to.kind}`);
	});
	return { moves, off };
}

test.each([403, 500])(
	'a hole whose own fetch fails (%i) after an answer for its address landed keeps that answer, tells no holeFailed, and rests',
	async (status) => {
		const E = ep(`life0000001${status === 403 ? 0 : 1}`);
		const out: ((r: Response) => void)[] = [];
		window.fetch = () => new Promise<Response>((resolve) => out.push(resolve));
		const failed: unknown[] = [];
		const { moves, off } = hole_moves();
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		try {
			const [el] = insert(plain_hole(E));
			bootDev();
			hear({ holeFailed: (e) => void failed.push(e) });
			await expect.poll(() => out.length, { timeout: 5_000 }).toBe(1);
			write({ a: frameAddress(E), v: stamp(), html: '<p data-testid="twin">twin</p>' });
			await expect
				.poll(() => el.querySelector('[data-testid="twin"]') !== null, { timeout: 5_000 })
				.toBe(true);
			out[0](new Response('', { status }));
			await expect
				.poll(() => moves.at(-1), { timeout: 5_000, message: 'its own fetch failed' })
				.toBe('hole: fetching -> idle');
			await tick(100);
			expect(out, 'no retry over its answer').toHaveLength(1);
			expect(el.querySelector('[data-testid="twin"]'), 'the answer stays up').not.toBeNull();
			expect(failed, 'an answer for its address came, so the hole did not fail').toEqual([]);
		} finally {
			off();
			hear_none();
		}
	}
);

test('a hole re-minted at an address that refuses fails and tells holeFailed, though its old address’s answer is still up', async () => {
	const E1 = ep('life00000012', 'cHJvcHMx');
	const E2 = ep('life00000012', 'cHJvcHMy');
	window.fetch = async (input) =>
		String(input).includes('cHJvcHMy')
			? new Response('', { status: 403 })
			: html('<p data-testid="old">old props</p>');
	const failed: { id: string; reason: string }[] = [];
	const { moves, off } = hole_moves();
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	try {
		const host = live_host('life0012');
		bootDev();
		hear({ holeFailed: (e) => void failed.push({ id: e.id, reason: e.reason }) });
		await host.tick(E1);
		await expect
			.poll(() => host.hole().querySelector('[data-testid="old"]') !== null, { timeout: 5_000 })
			.toBe(true);
		moves.length = 0;
		await host.tick(E2);
		await expect
			.poll(() => moves.at(-1), { timeout: 5_000, message: 'the new address refused' })
			.toBe('hole: fetching -> failed');
		expect(failed, 'its answer at the new address never came').toEqual([
			{ id: 'life00000012', reason: 'forbidden' }
		]);
	} finally {
		off();
		hear_none();
	}
});

test('a hole re-minted at an address whose fetch errs retries it, though its old address’s answer is still up', async () => {
	const E1 = ep('life00000013', 'cHJvcHMx');
	const E2 = ep('life00000013', 'cHJvcHMy');
	let new_asks = 0;
	window.fetch = async (input) => {
		if (!String(input).includes('cHJvcHMy')) return html('<p data-testid="old">old props</p>');
		return ++new_asks === 1
			? new Response('', { status: 500 })
			: html('<p data-testid="new">new props</p>');
	};
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	const host = live_host('life0013');
	bootDev();
	await host.tick(E1);
	await expect
		.poll(() => host.hole().querySelector('[data-testid="old"]') !== null, { timeout: 5_000 })
		.toBe(true);
	await host.tick(E2);
	await expect
		.poll(() => host.hole().querySelector('[data-testid="new"]') !== null, {
			timeout: 10_000,
			message: 'the new address is asked again, and its answer paints'
		})
		.toBe(true);
	expect(new_asks).toBe(2);
});

test('an answer from its old address that lands after a re-mint paints nothing and is not one for the new address: a refusal there leaves it failed', async () => {
	const E1 = ep('life00000014', 'cHJvcHMx');
	const E2 = ep('life00000014', 'cHJvcHMy');
	const refusals: (() => void)[] = [];
	window.fetch = (input) =>
		String(input).includes('cHJvcHMy')
			? new Promise<Response>((resolve) =>
					refusals.push(() => resolve(new Response('', { status: 403 })))
				)
			: Promise.resolve(html('<p data-testid="old">old props</p>'));
	const held = Promise.withResolvers<void>();
	let holding = false;
	const failed: string[] = [];
	const { moves, off } = hole_moves();
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	try {
		const host = live_host('life0014');
		bootDev();
		hear({
			answerParsed: ({ fragment }) => {
				if (!fragment.querySelector('[data-testid="old"]')) return;
				holding = true;
				return held.promise;
			},
			holeFailed: (e) => void failed.push(e.reason)
		});
		await host.tick(E1);
		await expect.poll(() => holding, { timeout: 5_000 }).toBe(true);
		await host.tick(E2);
		await expect.poll(() => refusals.length, { timeout: 5_000 }).toBe(1);
		held.resolve();
		refusals[0]();
		await expect
			.poll(() => failed, { timeout: 5_000, message: 'the new address refused' })
			.toEqual(['forbidden']);
		expect(moves.filter((m) => m.startsWith('hole:')).at(-1)).toBe('hole: fetching -> failed');
		await tick(100);
		expect(
			host.hole().querySelector('[data-testid="old"]'),
			'the old address’s answer, landing after the re-mint, is STALE'
		).toBeNull();
		expect(moves, 'nothing answered the hole').not.toContain('hole-answer: none -> answered');
	} finally {
		off();
		hear_none();
	}
});

test('an answer from its old address that lands after a re-mint, while the new address waits to retry, does not call off that retry', async () => {
	const E1 = ep('life00000016', 'cHJvcHMx');
	const E2 = ep('life00000016', 'cHJvcHMy');
	let new_asks = 0;
	window.fetch = async (input) => {
		if (!String(input).includes('cHJvcHMy')) return html('<p data-testid="old">old props</p>');
		return ++new_asks === 1
			? new Response('', { status: 500 })
			: html('<p data-testid="new">new props</p>');
	};
	const held = Promise.withResolvers<void>();
	let holding = false;
	const { moves, off } = hole_moves();
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	try {
		const host = live_host('life0016');
		bootDev();
		hear({
			answerParsed: ({ fragment }) => {
				if (!fragment.querySelector('[data-testid="old"]')) return;
				holding = true;
				return held.promise;
			}
		});
		await host.tick(E1);
		await expect.poll(() => holding, { timeout: 5_000 }).toBe(true);
		await host.tick(E2);
		await expect
			.poll(() => moves.at(-1), { timeout: 5_000, message: 'the new address erred' })
			.toBe('hole: fetching -> retrying');
		held.resolve();
		await expect
			.poll(() => host.hole().querySelector('[data-testid="new"]') !== null, {
				timeout: 10_000,
				message: 'the new address is asked again, and its answer paints'
			})
			.toBe(true);
		expect(new_asks).toBe(2);
	} finally {
		off();
		hear_none();
	}
});

test('a re-minted hole taken off and put back with its old address’s answer asks its new address, and a refusal there fails it', async () => {
	const E1 = ep('life00000015', 'cHJvcHMx');
	const E2 = ep('life00000015', 'cHJvcHMy');
	let new_asks = 0;
	const first_new = Promise.withResolvers<Response>();
	window.fetch = (input) => {
		if (!String(input).includes('cHJvcHMy'))
			return Promise.resolve(html('<p data-testid="old">old props</p>'));
		return ++new_asks === 1
			? first_new.promise
			: Promise.resolve(new Response('', { status: 403 }));
	};
	const failed: string[] = [];
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	try {
		const host = live_host('life0015');
		bootDev();
		hear({ holeFailed: (e) => void failed.push(e.reason) });
		await host.tick(E1);
		await expect
			.poll(() => host.hole().querySelector('[data-testid="old"]') !== null, { timeout: 5_000 })
			.toBe(true);
		await host.tick(E2);
		await expect.poll(() => new_asks, { timeout: 5_000 }).toBe(1);
		const hole = host.hole();
		const parent = hole.parentElement!;
		hole.remove();
		await tick();
		parent.append(hole);
		await expect
			.poll(() => failed, {
				timeout: 5_000,
				message: 'put back, it asks its new address, which refuses'
			})
			.toEqual(['forbidden']);
		expect(new_asks).toBe(2);
		expect(
			hole.querySelector('[data-testid="old"]'),
			'the old answer is painted again'
		).not.toBeNull();
	} finally {
		first_new.resolve(new Response('', { status: 403 }));
		hear_none();
	}
});

test('a re-minted hole put back, whose new address errs, tries again and settles', async () => {
	const E1 = ep('life00000018', 'cHJvcHMx');
	const E2 = ep('life00000018', 'cHJvcHMy');
	let new_asks = 0;
	window.fetch = async (input) => {
		if (!String(input).includes('cHJvcHMy')) return html('<p data-testid="old">old props</p>');
		return ++new_asks < 3
			? new Response('', { status: 500 })
			: html('<p data-testid="new">new props</p>');
	};
	const { moves, off } = hole_moves();
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	try {
		const host = live_host('life0018');
		bootDev();
		await host.tick(E1);
		await expect
			.poll(() => host.hole().querySelector('[data-testid="old"]') !== null, { timeout: 5_000 })
			.toBe(true);
		await host.tick(E2);
		await expect.poll(() => new_asks, { timeout: 5_000 }).toBe(1);
		const hole = host.hole();
		const parent = hole.parentElement!;
		hole.remove();
		await tick();
		parent.append(hole);
		await expect.poll(() => new_asks, { timeout: 5_000 }).toBe(2);
		await expect
			.poll(() => hole.querySelector('[data-testid="new"]') !== null, {
				timeout: 10_000,
				message: 'the page’s try asks the new address again, and its answer paints'
			})
			.toBe(true);
		expect(new_asks).toBe(3);
		expect(moves.filter((m) => m.startsWith('hole:')).at(-1)).toBe('hole: fetching -> idle');
	} finally {
		off();
	}
});

test('a refresh that re-mints a hole while its first fetch is out shows the new address’s answer, not the old one', async () => {
	// The live region's first render mints the hole at E1; its fetch is out when the next render
	// re-mints it at E2 (new props). The old answer lands last: the hole must end on E2's answer.
	const E1 = ep('life00000005', 'cHJvcHMx');
	const E2 = ep('life00000005', 'cHJvcHMy');
	const answers = new Map<string, (r: Response) => void>();
	window.fetch = (input) =>
		new Promise<Response>((resolve) =>
			answers.set(String(input).includes('cHJvcHMy') ? 'E2' : 'E1', resolve)
		);
	const live = document.createElement('ogygia-region');
	live.setAttribute('live', '');
	document.body.append(live);
	bootDev();
	type Live = { applyLive(desc: Record<string, unknown>): Promise<void> };
	const tick_with = (endpoint: string) =>
		(live as unknown as Live).applyLive({
			id: 'life-live',
			module: '',
			props: {},
			html: plain_hole(endpoint),
			url: ep('life0001live')
		});
	await tick_with(E1);
	await expect.poll(() => answers.has('E1'), { timeout: 5_000 }).toBe(true);
	await tick_with(E2);
	const hole = live.querySelector('ogygia-region')!;
	expect(hole.getAttribute('endpoint'), 'the refresh re-minted it').toBe(E2);
	await expect
		.poll(() => answers.has('E2'), { timeout: 5_000, message: 'the new address is asked for' })
		.toBe(true);
	answers.get('E2')!(html('<p data-testid="new">new props</p>'));
	await expect
		.poll(() => hole.querySelector('[data-testid="new"]') !== null, { timeout: 5_000 })
		.toBe(true);
	answers.get('E1')!(html('<p data-testid="old">old props</p>'));
	await tick(100);
	expect(hole.querySelector('[data-testid="old"]'), 'the old answer never paints').toBeNull();
	expect(hole.querySelector('[data-testid="new"]')).not.toBeNull();
});

test('a re-minted hole with no answer refetches after a refusal, after a server error, and after the network came back', async () => {
	// The first address is refused (`failed`); the refresh re-mints the hole and it refetches the new
	// one (`failed -> fetching`); a server error waits and refetches (`retrying -> fetching`); a
	// failure offline waits for the network and refetches (`offline -> fetching`).
	const E1 = ep('life00000008', 'cHJvcHMx');
	const E2 = ep('life00000008', 'cHJvcHMy');
	let online = true;
	Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online });
	let second = 0;
	window.fetch = async (input) => {
		if (!String(input).includes('cHJvcHMy')) return new Response('', { status: 403 });
		second++;
		if (second === 1) return new Response('', { status: 500 });
		if (second === 2) {
			online = false;
			throw new TypeError('Failed to fetch');
		}
		return html('<p data-testid="served">served</p>');
	};
	const moves: string[] = [];
	const stop = observe((name, from, to) => {
		if (name === 'hole' && to) moves.push(`${from.kind} -> ${to.kind}`);
	});
	try {
		const live = document.createElement('ogygia-region');
		live.setAttribute('live', '');
		document.body.append(live);
		bootDev();
		type Live = { applyLive(desc: Record<string, unknown>): Promise<void> };
		const tick_with = (endpoint: string) =>
			(live as unknown as Live).applyLive({
				id: 'life-live',
				module: '',
				props: {},
				html: plain_hole(endpoint),
				url: ep('life0002live')
			});
		await tick_with(E1);
		await expect.poll(() => moves.includes('fetching -> failed'), { timeout: 5_000 }).toBe(true);
		await tick_with(E2);
		await expect.poll(() => moves.includes('fetching -> offline'), { timeout: 5_000 }).toBe(true);
		online = true;
		window.dispatchEvent(new Event('online'));
		const hole = live.querySelector('ogygia-region')!;
		await expect
			.poll(() => hole.querySelector('[data-testid="served"]') !== null, { timeout: 5_000 })
			.toBe(true);
		expect(moves).toContain('failed -> fetching');
		expect(moves).toContain('retrying -> fetching');
		expect(moves).toContain('offline -> fetching');
	} finally {
		stop();
		delete (navigator as unknown as Record<string, unknown>).onLine;
	}
});

test('a hole answered twice moves once per answer, and the second answer is the one on screen', async () => {
	const E = ep('life00000006');
	window.fetch = async () => html('<p data-testid="first">first</p>');
	const moves: string[] = [];
	const stop = observe((name, from, to) => {
		if (name === 'hole-answer' && to) moves.push(`${from.kind} -> ${to.kind}`);
	});
	try {
		const [el] = insert(plain_hole(E));
		bootDev();
		await expect
			.poll(() => el.querySelector('[data-testid="first"]') !== null, { timeout: 5_000 })
			.toBe(true);
		// a refresh at its address (a write: a command that returned the region, a revalidate)
		const a = frameAddress(E);
		write({ a, v: stamp(), html: '<p data-testid="second">second</p>' });
		await expect
			.poll(() => el.querySelector('[data-testid="second"]') !== null, { timeout: 5_000 })
			.toBe(true);
		expect(moves, 'each answer on screen is a move of its own').toEqual([
			'none -> answered',
			'answered -> answered'
		]);
	} finally {
		stop();
	}
});

test('a hole that arms two media schedules disarms both when it leaves', async () => {
	const add = vi.spyOn(MediaQueryList.prototype, 'addEventListener');
	const remove = vi.spyOn(MediaQueryList.prototype, 'removeEventListener');
	const changes = (calls: unknown[][]) =>
		new Set(calls.filter((args) => args[0] === 'change').map((args) => args[1]));
	window.fetch = async () => html('<p>never</p>');
	// `when` and `prefetch` both media queries that do not match: both listen for a change
	const [el] = insert(
		`<ogygia-region render="defer" when="(min-width: 99999px)" prefetch="(min-height: 99999px)" endpoint="${ep('life00000004')}"><p>fallback</p></ogygia-region>`
	);
	bootDev();
	await tick();
	expect(changes(add.mock.calls).size, 'both schedules listen').toBe(2);
	el.remove();
	await tick();
	const removed = changes(remove.mock.calls);
	expect(
		[...changes(add.mock.calls)].filter((on) => !removed.has(on)),
		'no listener left behind'
	).toHaveLength(0);
});

test('a hole whose prefetch and island both wait to be visible stops watching for both when it leaves', async () => {
	const unobserve = vi.spyOn(IntersectionObserver.prototype, 'unobserve');
	window.fetch = async () => html(counter());
	// fetched at idle, warmed when visible, its island wakes when visible: far below the fold
	const [el] = insert(
		`<div style="height:5000px"></div>${interactive_hole(ep('life00000005'), 'when="idle" prefetch="visible" wake="visible"')}`
	);
	bootDev();
	await expect.poll(() => el.querySelector('button') !== null, { timeout: 5_000 }).toBe(true);
	await tick();
	el.remove();
	await tick();
	expect(
		unobserve.mock.calls.map(([target]) => target),
		'nothing watches the element after it left'
	).toContain(el);
});

test('an interaction island that fails to wake says so, and its click is replayed on the server markup', async () => {
	const errors: unknown[][] = [];
	vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void errors.push(args));
	// its module loads, but it is no component: hydrating it throws
	document.body.innerHTML =
		'<ogygia-region wake="interaction" entry="/test/browser/fixtures/entry-current.ts"><button id="press">press</button></ogygia-region>';
	bootDev();
	document.getElementById('press')!.click();
	await expect
		.poll(
			() => errors.some((args) => args.some((a) => String(a).includes('island_hydrate_failed'))),
			{
				timeout: 5_000
			}
		)
		.toBe(true);
	await expect
		.poll(
			() =>
				errors.some(
					(args) => (args[0] as { code?: string })?.code === 'interaction_hydrate_failed'
				),
			{ timeout: 5_000, message: 'the capture heard that the wake failed' }
		)
		.toBe(true);
});

test('an island whose own code takes its region off the page and then throws says its failure', async () => {
	const errors: unknown[][] = [];
	vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void errors.push(args));
	document.body.innerHTML = `<ogygia-region wake="interaction" entry="/test/browser/fixtures/rig-entry.ts?leaves-and-throws">${from_b64(inject('rig_render_b64'))}</ogygia-region>`;
	const el = document.querySelector<HTMLElement>('ogygia-region')!;
	rig_on_call((code) => {
		if (code !== 'mount') return;
		el.remove();
		throw new Error('the island throws as it mounts');
	});
	bootDev();
	el.querySelector('[data-rig]')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
	rig_gate('leaves-and-throws').resolve();
	try {
		await expect
			.poll(() => errors.some((args) => said_codes(args).includes('island_hydrate_failed')), {
				timeout: 5_000,
				message: 'the island’s throw is said'
			})
			.toBe(true);
	} finally {
		rig_on_call(null);
	}
});

test('an island whose own code takes its region off the page, renames its entry and throws says its failure under the entry it woke', async () => {
	const errors: unknown[][] = [];
	vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void errors.push(args));
	const entry = '/test/browser/fixtures/rig-entry.ts?leaves-renamed-and-throws';
	const next = '/test/browser/fixtures/rig-entry.ts?the-next-lifetime';
	document.body.innerHTML = `<ogygia-region wake="interaction" entry="${entry}">${from_b64(inject('rig_render_b64'))}</ogygia-region>`;
	const el = document.querySelector<HTMLElement>('ogygia-region')!;
	rig_on_call((code) => {
		if (code !== 'mount') return;
		if (el.isConnected) {
			el.remove();
			el.setAttribute('entry', next);
		}
		throw new Error('the island throws as it mounts');
	});
	bootDev();
	el.querySelector('[data-rig]')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
	rig_gate('leaves-renamed-and-throws').resolve();
	const link = (of: string) =>
		`https://ogygiajs.dev/e/island_hydrate_failed?${new URLSearchParams({ entry: of })}`;
	const names = (of: string) => errors.some((args) => said_lines(args).includes(link(of)));
	try {
		await expect
			.poll(() => names(entry) || names(next), {
				timeout: 5_000,
				message: 'the island’s throw is said'
			})
			.toBe(true);
		expect(names(next), 'said under the entry the region holds now').toBe(false);
		expect(names(entry), 'said under the entry it woke').toBe(true);
	} finally {
		rig_on_call(null);
	}
});

test('a module that throws after its region left the page says its failure', async () => {
	const errors: unknown[][] = [];
	vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void errors.push(args));
	const entry = '/test/browser/fixtures/rig-entry.ts?leaves-then-breaks';
	document.body.innerHTML = `<ogygia-region wake="interaction" entry="${entry}">${from_b64(inject('rig_render_b64'))}</ogygia-region>`;
	const el = document.querySelector<HTMLElement>('ogygia-region')!;
	rig_on_call((code) => {
		if (code === 'module') throw new Error('the module is broken');
	});
	bootDev();
	el.querySelector('[data-rig]')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
	try {
		await expect.poll(() => turn_loading(el), { message: 'its module is asked for' }).toBe(true);
		el.remove();
		await new Promise((r) => setTimeout(r, 0));
		rig_gate('leaves-then-breaks').resolve();
		const link = `https://ogygiajs.dev/e/island_hydrate_failed?${new URLSearchParams({ entry })}`;
		await expect
			.poll(() => errors.some((args) => said_lines(args).includes(link)), {
				timeout: 5_000,
				message: 'the broken module is said, with its entry'
			})
			.toBe(true);
	} finally {
		rig_on_call(null);
	}
});

test('a region taken out while its island loads and put back wakes once, and stops catching clicks once awake', async () => {
	const SLOW = '/test/browser/fixtures/slow-entry.ts';
	document.body.innerHTML = `<ogygia-region wake="load" entry="${SLOW}">${counter()}</ogygia-region>`;
	const el = document.querySelector<HTMLElement>('ogygia-region')!;
	bootDev();
	// its module is on its way (it takes 400 ms)
	await downloads.loading('slow-entry');
	el.remove();
	await tick(10); // out past its task: torn down
	document.body.append(el); // put back while the module still loads: it arms again
	await expect.poll(() => el.hasAttribute('data-hydrated'), { timeout: 5_000 }).toBe(true);
	await tick();
	// awake: a click is the island's own, never caught and queued for a replay
	const click = new MouseEvent('click', { bubbles: true, cancelable: true, composed: true });
	el.querySelector('button')!.dispatchEvent(click);
	expect(click.defaultPrevented, 'an awake island’s click is not held for a replay').toBe(false);
	expect(el.getAttribute('data-og-woke')).not.toBe('interaction');
});

test('a hole whose failed fetch lands as it leaves the page settles quietly, whatever the timing', async () => {
	const thrown: unknown[] = [];
	const on_rejection = (e: PromiseRejectionEvent) => {
		thrown.push(e.reason);
		e.preventDefault();
	};
	window.addEventListener('unhandledrejection', on_rejection);
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	try {
		// the failure, then the region's removal k microtasks later: one of them falls between the
		// fetch's task failing and the hole hearing of it
		for (let k = 0; k < 12; k++) {
			let answer!: (r: Response) => void;
			window.fetch = () => new Promise<Response>((r) => (answer = r));
			const [el] = insert(plain_hole(ep(`lifefail${String(k).padStart(4, '0')}`)));
			bootDev();
			await expect.poll(() => typeof answer, { timeout: 5_000 }).toBe('function');
			answer(new Response('', { status: 500 }));
			for (let i = 0; i < k; i++) await Promise.resolve();
			el.remove();
			await tick(20);
			_reset();
		}
	} finally {
		window.removeEventListener('unhandledrejection', on_rejection);
	}
	expect(thrown.map((e) => String((e as Error)?.message ?? e))).toEqual([]);
});

test('a re-minted hole put back, whose repaint of its old address’s answer lands after its new address refused, stays failed', async () => {
	const E1 = ep('life00000017', 'cHJvcHMx');
	const E2 = ep('life00000017', 'cHJvcHMy');
	let new_asks = 0;
	const first_new = Promise.withResolvers<Response>();
	window.fetch = (input) => {
		if (!String(input).includes('cHJvcHMy'))
			return Promise.resolve(html('<p data-testid="old">old props</p>'));
		return ++new_asks === 1
			? first_new.promise
			: Promise.resolve(new Response('', { status: 403 }));
	};
	const failed: string[] = [];
	const held = Promise.withResolvers<void>();
	let parses = 0;
	const { moves, off } = hole_moves();
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	try {
		const host = live_host('life0017');
		bootDev();
		hear({
			holeFailed: (e) => void failed.push(e.reason),
			answerParsed: ({ fragment }) => {
				if (!fragment.querySelector('[data-testid="old"]')) return;
				if (++parses < 2) return;
				return held.promise;
			}
		});
		await host.tick(E1);
		await expect
			.poll(() => host.hole().querySelector('[data-testid="old"]') !== null, { timeout: 5_000 })
			.toBe(true);
		await host.tick(E2);
		await expect.poll(() => new_asks, { timeout: 5_000 }).toBe(1);
		const hole = host.hole();
		const parent = hole.parentElement!;
		hole.remove();
		await tick();
		parent.append(hole);
		await expect.poll(() => failed, { timeout: 5_000 }).toEqual(['forbidden']);
		expect(parses).toBe(2);
		held.resolve();
		await tick(100);
		expect(
			moves.filter((m) => m.startsWith('hole:')).at(-1),
			'the old answer, painted again, does not end the new address’s failure'
		).toBe('hole: fetching -> failed');
	} finally {
		first_new.resolve(new Response('', { status: 403 }));
		off();
		hear_none();
	}
});

test('a re-minted hole put back, whose repaint of its old address’s answer lands after its new address erred, keeps retrying and settles', async () => {
	const E1 = ep('life00000019', 'cHJvcHMx');
	const E2 = ep('life00000019', 'cHJvcHMy');
	let new_asks = 0;
	const first_new = Promise.withResolvers<Response>();
	window.fetch = (input) => {
		if (!String(input).includes('cHJvcHMy'))
			return Promise.resolve(html('<p data-testid="old">old props</p>'));
		return ++new_asks === 1
			? first_new.promise
			: new_asks === 2
				? Promise.resolve(new Response('', { status: 500 }))
				: Promise.resolve(html('<p data-testid="new">new props</p>'));
	};
	const held = Promise.withResolvers<void>();
	let parses = 0;
	const { moves, off } = hole_moves();
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	try {
		const host = live_host('life0019');
		bootDev();
		hear({
			answerParsed: ({ fragment }) => {
				if (!fragment.querySelector('[data-testid="old"]')) return;
				if (++parses < 2) return;
				return held.promise;
			}
		});
		await host.tick(E1);
		await expect
			.poll(() => host.hole().querySelector('[data-testid="old"]') !== null, { timeout: 5_000 })
			.toBe(true);
		await host.tick(E2);
		await expect.poll(() => new_asks, { timeout: 5_000 }).toBe(1);
		const hole = host.hole();
		const parent = hole.parentElement!;
		hole.remove();
		await tick();
		parent.append(hole);
		await expect
			.poll(() => moves.at(-1), { timeout: 5_000, message: 'the new address erred' })
			.toBe('hole: fetching -> retrying');
		expect(parses).toBe(2);
		held.resolve();
		await expect
			.poll(() => new_asks, {
				timeout: 10_000,
				message: 'the page’s try asks the new address again'
			})
			.toBe(3);
		await expect
			.poll(() => hole.querySelector('[data-testid="new"]') !== null, {
				timeout: 5_000,
				message: 'the new address’s answer paints'
			})
			.toBe(true);
		expect(
			moves.filter((m) => m.startsWith('hole:')),
			'the old answer, painted again, does not end the new address’s retry'
		).not.toContain('hole: retrying -> idle');
	} finally {
		first_new.resolve(new Response('', { status: 403 }));
		held.resolve();
		off();
		hear_none();
	}
});
