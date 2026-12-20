import { afterEach, expect, test, vi } from 'vitest';
import { scope } from '@ogygia/machine';
import { patch } from '../_patch.ts';
import { tick } from './formal-rig-plans.ts';
import { link_boot } from '../../src/runtime/boot-link.ts';
import { init } from '../../src/runtime/lazy-link.ts';
import { SpaRouter } from '../../src/runtime/router.ts';
import { prepare_spa_document } from '../../src/runtime/seeds.ts';
import { runtime_session } from '../../src/runtime/session.ts';

const home = location.href;
const ROOT = '/router-history-app-replaced/';
const body_of = (page: string) => `<main data-page="${page}">${page}</main>`;
const html_of = (page: string) =>
	`<!doctype html><html><head><meta name="ogygia-router" content="plain"><meta name="ogygia-csr" content="false"><title>${page}</title></head><body>${body_of(page)}</body></html>`;

const owner = scope();
afterEach(() => {
	owner.close();
	vi.restoreAllMocks();
	history.replaceState(null, '', home);
});

function start_router(page: string): SpaRouter {
	init(link_boot());
	patch(owner, window, 'fetch', () => (input: RequestInfo | URL) => {
		const url = new URL(String(input instanceof Request ? input.url : input), location.href);
		return Promise.resolve(
			new Response(html_of(url.pathname.slice(ROOT.length)), {
				headers: { 'content-type': 'text/html', 'cache-control': 'no-store' }
			})
		);
	});
	history.replaceState(null, '', `${ROOT}${page}`);
	document.body.innerHTML = body_of(page);
	const meta = document.createElement('meta');
	meta.name = 'ogygia-router';
	document.head.append(meta);
	owner.defer(() => meta.remove());
	runtime_session.adopt_document_head();
	prepare_spa_document();
	const r = new SpaRouter();
	r.bust_page_cache();
	vi.spyOn(r, 'load_document').mockImplementation(() => {
		throw new Error('the router handed the navigation to the browser');
	});
	const added: Array<[EventTarget, string, EventListenerOrEventListenerObject | null]> = [];
	const hearing = scope();
	for (const target of [window, document] as EventTarget[])
		patch(
			hearing,
			target,
			'addEventListener',
			(add) =>
				function (this: EventTarget, type, fn, options) {
					added.push([this, type, fn]);
					return add.call(this, type, fn, options);
				}
		);
	try {
		r.start();
	} finally {
		hearing.close();
	}
	owner.defer(() => {
		for (const [target, type, fn] of added) target.removeEventListener(type, fn);
	});
	return r;
}

async function idle(r: SpaRouter): Promise<void> {
	const give_up = performance.now() + 5000;
	while (performance.now() < give_up) {
		await tick();
		if (r.nav.$kind === 'idle') {
			await tick();
			await tick();
			if (r.nav.$kind === 'idle') return;
		}
	}
	throw new Error(`the router is still ${r.nav.$kind}`);
}

async function click(r: SpaRouter, href: string): Promise<void> {
	const a = document.createElement('a');
	a.href = href;
	document.body.append(a);
	a.click();
	a.remove();
	await idle(r);
}

async function back(r: SpaRouter): Promise<void> {
	const popped = new Promise<void>((resolve) =>
		addEventListener('popstate', () => resolve(), { once: true })
	);
	history.back();
	await popped;
	await idle(r);
}

const on_screen = () => document.querySelector('main[data-page]')?.getAttribute('data-page');

test('#2444: Back onto a page’s own entry, after the app wrote that address over the next page’s entry and a link to a missing fragment, shows that page', async () => {
	const r = start_router('a');
	await click(r, `${ROOT}u`);
	await click(r, `${ROOT}b`);
	expect(on_screen()).toBe('b');
	history.replaceState(null, '', `${ROOT}u`);
	await click(r, '#missing');
	expect(location.pathname + location.hash).toBe(`${ROOT}u#missing`);

	await back(r);
	expect(location.pathname + location.hash).toBe(`${ROOT}u`);
	expect(on_screen()).toBe('b');

	await back(r);
	expect(location.pathname + location.hash).toBe(`${ROOT}u`);
	expect(on_screen()).toBe('u');
});

test('goto a fragment on the address the app wrote over the page’s own entry jumps there and keeps the page on screen', async () => {
	const r = start_router('a');
	const page = document.querySelector('main');
	const fetched = vi.spyOn(window, 'fetch');
	history.replaceState(history.state, '', `${ROOT}a?t=2`);

	await r.goto(`${ROOT}a?t=2#x`);
	await idle(r);

	expect(location.pathname + location.search + location.hash).toBe(`${ROOT}a?t=2#x`);
	expect(fetched).not.toHaveBeenCalled();
	expect(document.querySelector('main')).toBe(page);
});
