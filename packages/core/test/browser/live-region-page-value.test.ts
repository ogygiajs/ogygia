// A LIVE REGION UNDER A PAGE VALUE WHOSE CLASS DID NOT LOAD (#2289). A page value (the page seed, a
// provided context) never fails a region: a live tick that reads one while its class's load has
// failed waits for the page to settle the class, as a wake does, then goes live with the value
// missing. It once threw from the decode and failed the live region.
// Its own file: the class loaders are read once, when the module loads.
import { afterEach, expect, inject, test } from 'vitest';
import { observe } from '@ogygia/machine';
import { from_b64 } from './b64.ts';
import { wire_loaders } from '../_stubs/region.transportables.ts';
import { mark_live_head, TEST_MARK } from './_response-mark.ts';

const PATH = 'test/live-page-value';
const DROPPED = new TypeError(
	'Failed to fetch dynamically imported module: https://example.com/_app/stamp.js'
);
wire_loaders[PATH] = [
	async () => {
		throw DROPPED;
	},
	null,
	import.meta.url
] as const;

const { bootDev } = await import('../../src/runtime/full.ts');
const { serialize_provided_context } = await import('../../src/context-bridge.ts');
const { __register_transportable, wire } = await import('../../src/live-transport.ts');
const { note_class_download } = await import('../../src/class-downloads.ts');
const { _reset } = await import('../../src/runtime/frame-store.ts');

const LABEL = '/test/browser/fixtures/Label.svelte';
const label_html = () => from_b64(inject('label_render_b64'));

type LiveRegion = HTMLElement & {
	applyLive(desc: {
		id: string;
		module: string;
		props: Record<string, unknown>;
		html: string;
		hydrate?: string;
	}): Promise<void>;
};

const unmark: Array<() => void> = [];
afterEach(() => {
	for (const undo of unmark.splice(0)) undo();
	document.body.innerHTML = '';
	_reset();
});

test('a live region whose page context holds a class whose load failed goes live with the value missing, never failed (#2289)', async () => {
	unmark.push(mark_live_head());
	class Stamp {
		static [wire] = { encode: (s: Stamp) => s.label, decode: (l: string) => new Stamp(l) };
		readonly label: string;
		constructor(label: string) {
			this.label = label;
		}
	}
	__register_transportable('test/live-page-value-sent#Stamp', Stamp);
	const root = document.createElement('script');
	root.type = 'application/ogygia-ctx';
	root.setAttribute('data-ogygia-provide-page', '');
	root.setAttribute('data-og-mark', TEST_MARK);
	root.textContent = serialize_provided_context(
		new Map<string, unknown>([
			['stamp', new Stamp('context')],
			['theme', 'dark']
		])
	)!.replaceAll('test/live-page-value-sent', PATH);
	document.body.append(root);
	document.dispatchEvent(new Event('og:after-swap'));
	note_class_download(PATH, DROPPED);

	const live = document.createElement('ogygia-region') as LiveRegion;
	live.setAttribute('live', '');
	document.body.append(live);
	bootDev();

	const steps: string[] = [];
	const off = observe((name, _from, to) => {
		if (name === 'live-region' && to) steps.push(to.kind);
	});
	const said: string[] = [];
	const real_error = console.error;
	console.error = (...args: unknown[]) => void said.push(args.map(String).join(' '));
	try {
		await live.applyLive({
			id: 'live-page-value',
			module: LABEL,
			props: { text: 'tick' },
			html: label_html(),
			hydrate: 'load'
		});
		await expect.poll(() => steps.includes('live'), { timeout: 10_000 }).toBe(true);
	} finally {
		console.error = real_error;
		off();
	}
	expect(steps, 'never failed').not.toContain('failed');
	expect(said.filter((s) => s.includes('transportable_class_missing')).length, 'said once').toBe(1);
	expect(said.filter((s) => s.includes('island_hydrate_failed'))).toEqual([]);
});
