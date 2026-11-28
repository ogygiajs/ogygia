// A CLICK WHILE THE OPEN PAGE IS HELD FOR env.js (KIT-PUBLIC-ENV, #2212): the navigation chunk is app
// code (it imports the app's transport), so it waits too. The click does not: the router gives it to
// the browser at once. Its own file: the load is this frame's one, and it is held.
import { afterEach, expect, vi } from 'vitest';
import { commands } from 'vitest/browser';
import { PLAYWRIGHT, it_with_network_routes } from './_browsers.ts';
import { hold_open_page, holding } from '../../src/runtime/kit-env-first.ts';
import { link_boot } from '../../src/runtime/boot-link.ts';
import { init } from '../../src/runtime/lazy-link.ts';
import { SpaRouter } from '../../src/runtime/router.ts';
import { runtime_session } from '../../src/runtime/session.ts';
import { FIXTURE_BUILD } from '../_stubs/server.kit-env.ts';

const ENV = '/test/browser/fixtures/kit-app/env.js';
const MARK = '4'.repeat(24);

afterEach(async () => {
	vi.restoreAllMocks();
	if (PLAYWRIGHT) await commands.keep_downloads(ENV);
});

it_with_network_routes(
	'a navigation asked for while the open page is held goes to the browser at once',
	async () => {
		await commands.hold_downloads(ENV);
		init(link_boot());
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const html = document.createElement('template');
		html.innerHTML = `<script type="x" data-ogygia-runtime data-og-mark="${MARK}"></script><script type="application/ogygia-env-served" data-og-mark="${MARK}">${FIXTURE_BUILD}</script>`;
		const placed = [...html.content.children];
		document.head.prepend(...placed);
		hold_open_page();
		expect(holding()).toBe(true);
		const r = new SpaRouter();
		const handed = vi.spyOn(r, 'hand_off').mockImplementation(() => {});
		for (const step of [{ push: true }, { push: false, type: 'popstate' }]) {
			handed.mockClear();
			const going = r.navigate(new URL('/held-click', location.href), step);
			await new Promise((done) => setTimeout(done, 200));
			expect(handed, JSON.stringify(step)).toHaveBeenCalledOnce();
			await going;
		}
		runtime_session.visit.scope.close();
		runtime_session.reset();
		for (const el of placed) el.remove();
	}
);
