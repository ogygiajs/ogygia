// PAGE FACTS AFTER A NAVIGATION SETTLE THE PAGE ON SCREEN'S SEED CLASSES (#2289). A region's answer
// brings page facts, and before they seed the page the runtime settles the classes the page's seed
// holds (runtime/core.ts, through the boot link's `page_classes_for(document, visit, 'facts')`). After a real
// router navigation that is the next page's seed, never the page before's: a class only the first
// page held is not asked for, nor said, on a page that never holds it.
// Its own file: the class loaders are read once, when the module loads.
import { afterEach, expect, test, vi } from 'vitest';
import { wire_loaders } from '../_stubs/region.transportables.ts';
import { mark_live_head, TEST_MARK, TEST_MARK_ATTR } from './_response-mark.ts';

const PATH = 'test/first-page-only';
const asked: string[] = [];
wire_loaders[PATH] = [
	async () => {
		asked.push(PATH);
		throw new Error(`${PATH} did not download`);
	},
	null,
	import.meta.url
] as const;

const { link_boot } = await import('../../src/runtime/boot-link.ts');
const { init, boot_link } = await import('../../src/runtime/lazy-link.ts');
const { SpaRouter } = await import('../../src/runtime/router.ts');
const { prepare_spa_document } = await import('../../src/runtime/seeds.ts');
const { L_PAGE_CLASSES_FOR, L_RUNTIME_SESSION } =
	await import('../../src/runtime/boot-link-index.ts');

const real_fetch = window.fetch;
const home = location.href;

afterEach(() => {
	window.fetch = real_fetch;
	history.replaceState(null, '', home);
});

test('page facts after a navigation settle the next page’s seed classes, not the page before’s: nothing asked for, nothing said (#2289)', async () => {
	init(link_boot());
	const unmark = mark_live_head();
	const said = vi.spyOn(console, 'error').mockImplementation(() => {});
	try {
		document.body.innerHTML = `<p>first</p><script type="application/ogygia-page"${TEST_MARK_ATTR}>[{"data":1},{"x":2},["${PATH}#Stamp",3],1]</script>`;
		prepare_spa_document();
		const session = boot_link()[L_RUNTIME_SESSION];
		// the first page's facts: its seed's class is settled (and, failing, given up) for it
		await boot_link()[L_PAGE_CLASSES_FOR]!(document, session.visit, 'facts');
		const on_first = asked.length;
		expect(on_first, 'the first page asked for its class').toBeGreaterThan(0);

		window.fetch = async () =>
			new Response(
				`<!doctype html><html><head><meta name="ogygia-router" content="plain"><script data-ogygia-runtime data-og-mark="${TEST_MARK}" type="application/x-runtime-stand-in"></script><title>next</title></head><body><p data-og-no-reconcile>next</p><script type="application/ogygia-page" data-og-format="json"${TEST_MARK_ATTR}>{"data":{"who":"next"}}</script></body></html>`,
				{ status: 200, headers: { 'content-type': 'text/html' } }
			);
		const r = new SpaRouter();
		vi.spyOn(r, 'hand_off').mockImplementation(() => {
			if (r.nav.now.kind !== 'idle') r.nav.$go('idle');
		});
		await r.navigate(new URL('/page-facts-seed-classes-next', location.href));
		await expect.poll(() => r.nav.now.kind, { timeout: 2_000 }).toBe('idle');
		said.mockClear();

		// the next page's facts
		const settled = boot_link()[L_PAGE_CLASSES_FOR]!(document, session.visit, 'facts');
		await settled;
		expect(settled, 'the next page’s seed holds no class').toBeNull();
		expect(asked.length, 'nothing asked for on the next page').toBe(on_first);
		expect(said).not.toHaveBeenCalled();
	} finally {
		said.mockRestore();
		unmark();
	}
});
