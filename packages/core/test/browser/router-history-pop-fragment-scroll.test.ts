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
const ROOT = '/router-history-pop-fragment-scroll/';
const body_of = (page: string) =>
	`<main data-page="${page}">${page}<div style="height: 6000px"></div></main>`;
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

test('Back between two fragments no element has keeps the page where it is while popstate runs', async () => {
	const r = start_router('a');
	scrollTo(0, 600);
	await click(r, '#row-1');
	expect(location.hash).toBe('#row-1');
	scrollTo(0, 1200);
	await click(r, '#row-2');
	expect(location.hash).toBe('#row-2');
	expect(Math.round(scrollY)).toBe(1200);
	let in_event = -1;
	const seen = new Promise<void>((resolve) =>
		addEventListener(
			'popstate',
			() => {
				in_event = Math.round(scrollY);
				resolve();
			},
			{ once: true }
		)
	);
	history.back();
	await seen;
	await idle(r);
	expect(location.hash).toBe('#row-1');
	expect(in_event, 'scrollY as the Back’s popstate runs, after the router’s handler').toBe(1200);
	await new Promise((done) => requestAnimationFrame(() => setTimeout(done, 300)));
	expect(Math.round(scrollY), 'scrollY once the browser restored it').toBe(1200);
});
