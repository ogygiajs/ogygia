// A region whose answer holds a `<noscript>` waits for the noscript scan before it parses the
// answer (#2523). One that leaves the page meanwhile parses nothing: its sheets never reach the head,
// and its paint ends.
import { afterEach, expect, inject, test, vi } from 'vitest';
import { from_b64 } from './b64.ts';
import { observe } from '@ogygia/machine';
import { bootDev } from '../../src/runtime/full.ts';
import { _reset, stamp, write } from '../_frames.ts';
import { frameAddress } from '../../src/frame.ts';

const held = vi.hoisted(() => {
	let open = (): void => {};
	const gate = new Promise<void>((r) => (open = r));
	return { gate, open: () => open() };
});

vi.mock('../../src/runtime/noscript-text.ts', async (original) => {
	await held.gate;
	return original();
});

type LiveRegion = HTMLElement & {
	applyLive(desc: {
		id: string;
		module: string;
		props: Record<string, unknown>;
		html: string;
		url?: string;
		hydrate?: string;
	}): Promise<void>;
};

const answer = (id: string) =>
	`<style data-ogygia-region-css="${id}">.${id}{}</style><p data-tick>1</p><noscript><b>n</b></noscript>`;
const tick = (ms = 50) => new Promise((r) => setTimeout(r, ms));

afterEach(() => {
	document.body.innerHTML = '';
	_reset();
});

test('a hole, a static live region and an interactive one that leave the page while their answers wait on the noscript scan add no sheet to the head and end their paint', async () => {
	const painting = new Set<string>();
	const off = observe((name, from, to) => {
		if (name !== 'region-paint') return;
		if (to?.kind === 'painting') painting.add(String(from?.kind));
		else painting.clear();
	});
	try {
		const endpoint = '/__ogygia__?id=scanleft001&props=W3t9XQ&exp=9999999999&sig=stub';
		const a = frameAddress(endpoint);
		write({ a, v: stamp(), html: '<p data-tick>0</p>' });
		document.body.innerHTML = `<ogygia-region render="defer" when="load" endpoint="${endpoint}"><p>fallback</p></ogygia-region>`;
		const hole = document.querySelector('ogygia-region')!;
		const live = document.createElement('ogygia-region') as LiveRegion;
		live.setAttribute('live', '');
		const island = document.createElement('ogygia-region') as LiveRegion;
		island.setAttribute('live', '');
		document.body.append(live, island);
		bootDev();
		await expect
			.poll(() => hole.querySelector('[data-tick]')?.textContent, { timeout: 2_000 })
			.toBe('0');
		const url = '/__ogygia__?id=scanleft002&props=W3t9XQ&exp=9999999999&sig=stub';
		await live.applyLive({
			id: 'scanleft002',
			module: '',
			props: {},
			html: '<p data-tick>0</p>',
			url
		});
		write({ a, v: stamp(), html: answer('scanlefthole') });
		void live.applyLive({
			id: 'scanleft002',
			module: '',
			props: {},
			html: answer('scanleftlive'),
			url
		});
		void island.applyLive({
			id: 'scanleft003',
			module: '/test/browser/fixtures/Label.svelte',
			props: { text: 'one' },
			html: `<style data-ogygia-region-css="scanleftisland">.scanleftisland{}</style>${from_b64(inject('label_render_b64'))}<noscript><b>n</b></noscript>`,
			hydrate: 'load'
		});
		await expect.poll(() => painting.size, { timeout: 2_000 }).toBeGreaterThan(0);
		await tick(100);
		hole.remove();
		live.remove();
		island.remove();
		held.open();
		await tick(600);
		expect(document.head.querySelector('[data-ogygia-region-css="scanlefthole"]')).toBeNull();
		expect(document.head.querySelector('[data-ogygia-region-css="scanleftlive"]')).toBeNull();
		expect(document.head.querySelector('[data-ogygia-region-css="scanleftisland"]')).toBeNull();
		expect(painting.size, 'every paint is over').toBe(0);
	} finally {
		off();
		held.open();
	}
});
