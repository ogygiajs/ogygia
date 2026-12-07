// A hole reads each slot's markup from its answer before placing it, so an island the answer
// holds keeps its slots from that read and never parses its own pristine copy again.
import { afterEach, expect, test, vi } from 'vitest';

const parses = vi.hoisted(() => ({ count: 0 }));

vi.mock('../../src/runtime/html-sink.ts', async (original) => {
	const real = await original<typeof import('../../src/runtime/html-sink.ts')>();
	return {
		...real,
		parse_region_html: (...args: Parameters<typeof real.parse_region_html>) => {
			parses.count++;
			return real.parse_region_html(...args);
		}
	};
});

const { bootDev } = await import('../../src/runtime/full.ts');
const { region_fragment } = await import('./_html.ts');
const { answer_slots } = await import('../../src/runtime/slot-keep.ts');
const { SLOT_HTML } = await import('../../src/wire-markup.ts');

afterEach(() => {
	document.body.innerHTML = '';
});

test('an island a hole’s answer holds keeps its slots from the answer the hole read, without parsing its pristine copy again (#2526)', () => {
	bootDev();
	const { frag } = region_fragment(
		'<ogygia-region entry="/test/browser/fixtures/Counter.svelte" wake="interaction"><ogygia-slot data-og-slot="og1"><p>server</p></ogygia-slot></ogygia-region>'
	);
	answer_slots(frag);
	parses.count = 0;
	document.body.append(frag);
	const slot = document.querySelector('ogygia-slot') as Element & { [SLOT_HTML]?: string };
	expect(slot[SLOT_HTML]).toBe('<ogygia-slot data-og-slot="og1"><p>server</p></ogygia-slot>');
	expect(parses.count).toBe(0);
});
