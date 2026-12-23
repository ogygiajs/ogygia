// AN ANSWER THAT NEVER PAINTS BRINGS NOTHING TO THE PAGE (#3062). A region's answer waits for its
// sheets and `answerParsed` before it paints, and can be dropped in that wait: a newer frame or tick
// paints first, or the hole was re-minted away from the address it came from. Its page facts must not
// reach `page.data`, and the sheets it put in the head are used by no region, so a navigation takes
// them out like any sheet no region uses.
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import { stringify } from 'devalue';
import { bootDev } from '../../src/runtime/full.ts';
import { boot_link, init } from '../../src/runtime/lazy-link.ts';
import { link_boot } from '../../src/runtime/boot-link.ts';
import type { NavLink } from '../../src/runtime/boot-link.ts';
import { L_LOAD_DEVALUE } from '../../src/runtime/boot-link-index.ts';
import { seed_page_once } from '../../src/runtime/seeds.ts';
import { sheets_in_use } from '../../src/runtime/region-sheets.ts';
import { page_state, set_page } from '../../src/shims/page-store.svelte.ts';
import { _reset, stamp, write } from '../_frames.ts';
import { frameAddress } from '../../src/frame.ts';
import { hear, hear_none } from '../_hooks.ts';

const COUNTER = '/test/browser/fixtures/Counter.svelte';
const ep = (id: string, props = 'W3t9XQ') =>
	`/__ogygia__?id=${id}&props=${props}&exp=9999999999&sig=stub`;

const real_fetch = window.fetch;
beforeAll(async () => {
	await import('../../src/runtime/hydrate-core.ts');
}, 120_000);
afterEach(() => {
	window.fetch = real_fetch;
	vi.restoreAllMocks();
	hear_none();
	document.body.innerHTML = '';
	_reset();
	set_page({ data: {} });
});

const html = (body: string) =>
	new Response(body, { status: 200, headers: { 'content-type': 'text/html' } });

/** An answer whose page facts set `key`, with a region sheet named after it. */
const answer = (key: string) =>
	`<script type="application/ogygia-page-facts">${stringify({ [key]: true })}\x3C/script><style data-ogygia-region-css="${key}">.${key}{color:red}</style><p data-testid="${key}">${key}</p>`;

const plain_hole = (endpoint: string) =>
	`<ogygia-region render="defer" when="load" endpoint="${endpoint}"><p data-fallback>loading</p></ogygia-region>`;

const tick = (ms = 50) => new Promise((r) => setTimeout(r, ms));

/** `page.data` once the next hydrate took what answers queued for it. */
async function page_data(): Promise<Record<string, unknown>> {
	init(link_boot());
	await (boot_link() as NavLink)[L_LOAD_DEVALUE]();
	seed_page_once();
	return page_state.data as Record<string, unknown>;
}

/** Holds every answer whose markup carries `key`'s element in `answerParsed` until `release()`. */
function hold(key: string) {
	const held = Promise.withResolvers<void>();
	let holding = false;
	hear({
		answerParsed: ({ fragment }) => {
			if (!fragment.querySelector(`[data-testid="${key}"]`)) return;
			holding = true;
			return held.promise;
		}
	});
	return { holding: () => holding, release: () => held.resolve() };
}

function expect_dropped(key: string, data: Record<string, unknown>): void {
	expect(Object.keys(data), 'the dropped answer’s page facts never reach page.data').not.toContain(
		key
	);
	const sheet = document.head.querySelector(`style[data-ogygia-region-css="${key}"]`);
	if (sheet !== null)
		expect(sheets_in_use().used.has(sheet), 'no region uses the dropped answer’s sheet').toBe(
			false
		);
}

test('a hole’s answer that a newer frame paints over while it waits brings no page facts', async () => {
	const E = ep('dropped00001');
	window.fetch = async () => html(answer('dropped_hole_older'));
	const box = document.createElement('div');
	box.innerHTML = plain_hole(E);
	const el = box.firstElementChild as HTMLElement;
	document.body.append(el);
	bootDev();
	const held = hold('dropped_hole_older');
	await expect.poll(held.holding, { timeout: 5_000 }).toBe(true);
	write({ a: frameAddress(E), v: stamp(), html: answer('painted_hole_newer') });
	await expect
		.poll(() => el.querySelector('[data-testid="painted_hole_newer"]') !== null, {
			timeout: 5_000
		})
		.toBe(true);
	held.release();
	await tick(100);
	expect(el.querySelector('[data-testid="dropped_hole_older"]')).toBeNull();
	const data = await page_data();
	expect(data.painted_hole_newer, 'the answer that painted brought its facts').toBe(true);
	expect_dropped('dropped_hole_older', data);
});

test('a hole’s answer from an address it was re-minted away from while it waits brings no page facts', async () => {
	const E1 = ep('dropped00002', 'cHJvcHMx');
	const E2 = ep('dropped00002', 'cHJvcHMy');
	window.fetch = async (input) =>
		html(
			String(input).includes('cHJvcHMy')
				? answer('painted_hole_new_address')
				: answer('dropped_hole_old_address')
		);
	const live = document.createElement('ogygia-region');
	live.setAttribute('live', '');
	document.body.append(live);
	type Live = { applyLive(desc: Record<string, unknown>): Promise<void> };
	const tick_with = (endpoint: string) =>
		(live as unknown as Live).applyLive({
			id: 'dropped-live',
			module: '',
			props: {},
			html: plain_hole(endpoint),
			url: ep('dropped0live')
		});
	bootDev();
	const held = hold('dropped_hole_old_address');
	await tick_with(E1);
	await expect.poll(held.holding, { timeout: 5_000 }).toBe(true);
	await tick_with(E2);
	const hole = () => live.querySelector('ogygia-region')!;
	await expect
		.poll(() => hole().querySelector('[data-testid="painted_hole_new_address"]') !== null, {
			timeout: 5_000
		})
		.toBe(true);
	held.release();
	await tick(100);
	expect(hole().querySelector('[data-testid="dropped_hole_old_address"]')).toBeNull();
	const data = await page_data();
	expect(data.painted_hole_new_address, 'the answer that painted brought its facts').toBe(true);
	expect_dropped('dropped_hole_old_address', data);
});

test('a live region’s tick that a newer tick paints over while it waits brings no page facts', async () => {
	const live = document.createElement('ogygia-region');
	live.setAttribute('live', '');
	document.body.append(live);
	type Live = { applyLive(desc: Record<string, unknown>): Promise<void> };
	const tick_with = (body: string) =>
		(live as unknown as Live).applyLive({
			id: 'dropped-static',
			module: '',
			props: {},
			html: body
		});
	bootDev();
	const held = hold('dropped_live_static');
	const first = tick_with(answer('dropped_live_static'));
	await expect.poll(held.holding, { timeout: 5_000 }).toBe(true);
	await tick_with(answer('painted_live_static'));
	expect(live.querySelector('[data-testid="painted_live_static"]')).not.toBeNull();
	held.release();
	await first;
	await tick(100);
	expect(live.querySelector('[data-testid="dropped_live_static"]')).toBeNull();
	const data = await page_data();
	expect(data.painted_live_static, 'the tick that painted brought its facts').toBe(true);
	expect_dropped('dropped_live_static', data);
});

test('a live region’s interactive tick that a static tick paints over while it waits brings no page facts', async () => {
	const live = document.createElement('ogygia-region');
	live.setAttribute('live', '');
	document.body.append(live);
	type Live = { applyLive(desc: Record<string, unknown>): Promise<void> };
	const apply = (desc: Record<string, unknown>) => (live as unknown as Live).applyLive(desc);
	bootDev();
	const held = hold('dropped_live_interactive');
	const first = apply({
		id: 'dropped-interactive',
		module: COUNTER,
		hydrate: 'load',
		props: {},
		html: answer('dropped_live_interactive')
	});
	await expect.poll(held.holding, { timeout: 10_000 }).toBe(true);
	await apply({
		id: 'dropped-interactive',
		module: '',
		props: {},
		html: answer('painted_live_after')
	});
	expect(live.querySelector('[data-testid="painted_live_after"]')).not.toBeNull();
	held.release();
	await first;
	await tick(100);
	expect(live.querySelector('[data-testid="dropped_live_interactive"]')).toBeNull();
	const data = await page_data();
	expect(data.painted_live_after, 'the tick that painted brought its facts').toBe(true);
	expect_dropped('dropped_live_interactive', data);
});
