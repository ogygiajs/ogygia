// A class in the page seed or the page's context root whose module failed to download (#2289). Its
// decode throws the failure to the wake, which tries again on its code's rule, and nothing keeps the
// seed or the context as read: the next wake, or the next ask after a navigation, decodes again.
import { afterEach, beforeEach, expect, it } from 'vitest';
import { stringify } from 'devalue';
import { link_boot } from '../../src/runtime/boot-link.ts';
import { init } from '../../src/runtime/lazy-link.ts';
import { load_devalue } from '../../src/runtime/devalue-lane.ts';
import {
	apply_soft_invalidate_doc,
	page_seed_of,
	prepare_spa_document,
	seed_page_once
} from '../../src/runtime/seeds.ts';
import { page_state } from '../../src/shims/page-store.svelte.ts';
import { collect_provided_context, serialize_provided_context } from '../../src/context-bridge.ts';
import { __register_transportable, wire } from '../../src/live-transport.ts';
import { note_class_download } from '../../src/class-downloads.ts';
import { failed_download } from '../../src/runtime/import-again.ts';
import { transport_decoders } from '../../src/runtime/app-transport.ts';
import { TEST_MARK, mark_live_head } from './_response-mark.ts';

init(link_boot());
// (a seed with a custom type takes devalue's lane: the boot loads it before a wake reads the seed)
await load_devalue();

/** A dropped download, in Chromium's words. */
const DROPPED = new TypeError(
	'Failed to fetch dynamically imported module: https://example.com/_app/stamp.js'
);

/** A class the app's transport carries in the page seed: its decoder fails as a class whose module
 *  dropped does, until `healed`. */
class SeedStamp {
	readonly label: string;
	constructor(label: string) {
		this.label = label;
	}
}
let healed = false;
(transport_decoders as Record<string, (v: never) => unknown>).SeedStamp = (label: unknown) => {
	if (!healed) throw Object.assign(new Error('transportable_class_missing'), { cause: DROPPED });
	return new SeedStamp(label as string);
};

const placed: Element[] = [];
function seed_script(doc: Document, label: string): void {
	const el = doc.createElement('script');
	el.type = 'application/ogygia-page';
	el.setAttribute('data-og-mark', TEST_MARK);
	el.textContent = stringify(
		{ data: { stamp: new SeedStamp(label) } },
		{ SeedStamp: (v: unknown) => (v instanceof SeedStamp ? v.label : undefined) }
	);
	doc.body.append(el);
	placed.push(el);
}
const stamp = () => (page_state.data as { stamp?: SeedStamp } | undefined)?.stamp;

const unmark: Array<() => void> = [];
beforeEach(() => {
	healed = false;
	prepare_spa_document();
	document.dispatchEvent(new Event('og:after-swap'));
	unmark.push(mark_live_head());
});
afterEach(() => {
	for (const el of placed.splice(0)) el.remove();
	for (const undo of unmark.splice(0)) undo();
});

it('a page seed whose class dropped throws its download to the wake, and is read again by the next one', () => {
	seed_script(document, 'live');

	let thrown: unknown;
	try {
		seed_page_once();
	} catch (error) {
		thrown = error;
	}
	expect(failed_download(thrown)).toBe(DROPPED);
	expect(stamp()).toBeUndefined();

	healed = true;
	seed_page_once();
	expect(stamp()?.label).toBe('live');
});

it('a navigation whose next seed holds a class that dropped leaves the page unseeded: the next wake reads it', () => {
	const doc = document.implementation.createHTMLDocument('next');
	const head = doc.createElement('script');
	head.setAttribute('data-ogygia-runtime', '');
	head.setAttribute('data-og-mark', TEST_MARK);
	doc.head.append(head);
	seed_script(doc, 'next');

	expect(page_seed_of(doc)).toBeNull();
	apply_soft_invalidate_doc(doc);
	expect(stamp()).toBeUndefined();

	// the swap put the next page's body in: its seed is the live document's now
	seed_script(document, 'next');
	healed = true;
	seed_page_once();
	expect(stamp()?.label).toBe('next');
	expect((page_seed_of(doc)?.data as { stamp?: SeedStamp } | undefined)?.stamp?.label).toBe('next');
});

it('a page context root whose class dropped throws its download to the wake, and is read again by the next one', () => {
	class Sent {
		static [wire] = { encode: (s: Sent) => s.label, decode: (l: string) => new Sent(l) };
		readonly label: string;
		constructor(label: string) {
			this.label = label;
		}
	}
	__register_transportable('test/class-download-seeds#Sent', Sent);
	const text = serialize_provided_context(new Map([['stamp', new Sent('context')]]))!.replace(
		'test/class-download-seeds#Sent',
		'test/class-download-dropped#Sent'
	);
	const el = document.createElement('script');
	el.type = 'application/ogygia-ctx';
	el.setAttribute('data-ogygia-provide-page', '');
	el.setAttribute('data-og-mark', TEST_MARK);
	el.textContent = text;
	document.body.append(el);
	placed.push(el);
	note_class_download('test/class-download-dropped', DROPPED);

	let thrown: unknown;
	try {
		collect_provided_context(null);
	} catch (error) {
		thrown = error;
	}
	expect(failed_download(thrown)).toBe(DROPPED);

	class Received {
		static [wire] = { encode: (s: Received) => s.label, decode: (l: string) => new Received(l) };
		readonly label: string;
		constructor(label: string) {
			this.label = label;
		}
	}
	__register_transportable('test/class-download-dropped#Sent', Received);
	note_class_download('test/class-download-dropped', undefined);
	expect((collect_provided_context(null)?.get('stamp') as Received | undefined)?.label).toBe(
		'context'
	);
});
