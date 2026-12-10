// A held region's wake as the devtools see it: it starts, and it ends, as an island's does (#2646).
// Its island wakes on the region's wake machine, which says `region.hydrate.start`; a wake that
// lands says `region.hydrate.done`, one that fails `region.hydrate.failed`. (devtools on for this
// file: the gate is read off the global at first import)
import { afterEach, expect, inject, test, vi } from 'vitest';
import { from_b64 } from './b64.ts';

(globalThis as unknown as { __OGYGIA_DEVTOOLS__: boolean }).__OGYGIA_DEVTOOLS__ = true;
const { bootDev } = await import('../../src/runtime/full.ts');
const { _reset } = await import('../../src/runtime/frame-store.ts');
const { snapshot, clear, configure } = await import('../../src/events/bus.ts');

const LABEL = '/test/browser/fixtures/Label.svelte';
const MISSING = '/test/browser/fixtures/NoSuchIsland.svelte';

type LiveRegion = HTMLElement & {
	applyLive(desc: {
		id: string;
		module: string;
		props: Record<string, unknown>;
		html: string;
		hydrate?: string;
	}): Promise<void>;
};

afterEach(() => {
	vi.restoreAllMocks();
	document.body.innerHTML = '';
	_reset();
});

async function held(module: string): Promise<string[]> {
	configure({ active: true, cap: 4096 });
	clear();
	const el = document.createElement('ogygia-region') as LiveRegion;
	el.setAttribute('live', '');
	document.body.append(el);
	bootDev();
	await el.applyLive({
		id: module,
		module,
		props: { text: 'one' },
		html: from_b64(inject('label_render_b64')),
		hydrate: 'load'
	});
	return snapshot()
		.filter((e) => e.name.startsWith('region.hydrate.'))
		.filter((e) => (e as { entry?: string }).entry === module)
		.map((e) => e.name);
}

test("a held region's wake that lands says it started and it is done", async () => {
	expect(await held(LABEL)).toEqual(['region.hydrate.start', 'region.hydrate.done']);
});

test("a held region's wake that fails says it started and it failed", async () => {
	vi.spyOn(console, 'error').mockImplementation(() => {});
	expect(await held(MISSING)).toEqual(['region.hydrate.start', 'region.hydrate.failed']);
});
