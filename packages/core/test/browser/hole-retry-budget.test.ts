// A PAGE'S HOLES SHARE ONE RETRY BUDGET (#2371). When the region endpoint fails for every hole at
// once (an outage), each hole trying again on its own multiplies the load on a server that is
// already down. The page's retries are capped by the budget `region_fetch` names; a hole failing
// alone keeps its tries.
import { afterEach, expect, test, vi } from 'vitest';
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
