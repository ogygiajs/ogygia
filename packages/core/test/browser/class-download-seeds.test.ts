// A class in the page seed or a provided context whose module was given up (#2289): the page
// gave up its tries (runtime/wire-classes.ts), said it once, and the seed and the context read with
// its values missing and the rest of them, so no region fails for a value only some of them read.
// A dropped class is given up for its page only: once that page's visit ends, it is not given up.
import { afterEach, beforeEach, expect, it } from 'vitest';
import { stringify } from 'devalue';
import { rootLife } from '@ogygia/machine';
import { link_boot } from '../../src/runtime/boot-link.ts';
import { init } from '../../src/runtime/lazy-link.ts';
import { load_devalue } from '../../src/runtime/devalue-lane.ts';
import { prepare_spa_document, seed_page_once } from '../../src/runtime/seeds.ts';
import { transport_decoders } from '../../src/runtime/app-transport.ts';
import { page_state } from '../../src/shims/page-store.svelte.ts';
import { collect_provided_context, serialize_provided_context } from '../../src/context-bridge.ts';
import { __register_transportable, register_wire_kind, wire } from '../../src/live-transport.ts';
import { REF_WIRE_KEY, ref_reducer, ref_reviver } from '../../src/ref.ts';
import { class_given_up, give_up_class, note_class_download } from '../../src/class-downloads.ts';
import { TEST_MARK, mark_live_head } from './_response-mark.ts';

init(link_boot());
register_wire_kind();
// (a seed with a custom type takes devalue's lane: the boot loads it before a wake reads the seed)
await load_devalue();

/** A dropped download, in Chromium's words. */
const DROPPED = new TypeError(
	'Failed to fetch dynamically imported module: https://example.com/_app/stamp.js'
);

/** A wired class, registered under `tag`. */
function wired(tag: string) {
	class Stamp {
		static [wire] = {
			encode: (s: Stamp) => s.label,
			decode: (label: string) => new Stamp(label)
		};
		readonly label: string;
		constructor(label: string) {
			this.label = label;
		}
	}
	__register_transportable(tag, Stamp);
	return Stamp;
}

/** The tag a value is sent under, then the tag the page names instead: a class not loaded here. */
const SENT = (name: string) => `test/class-download-sent-${name}#Stamp`;
const AWAY = (name: string) => `test/class-download-away-${name}#Stamp`;
const away_path = (name: string) => `test/class-download-away-${name}`;

const placed: Element[] = [];
function script(attrs: Record<string, string>, text: string): void {
	const el = document.createElement('script');
	for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
	el.setAttribute('data-og-mark', TEST_MARK);
	el.textContent = text;
	document.body.append(el);
	placed.push(el);
}

/** A page seed whose `data` is `data`, its wired values of the class `name` named under its away tag. */
function seed(name: string, data: Record<string, unknown>): void {
	const text = stringify({ data }, { [REF_WIRE_KEY]: ref_reducer() }).replaceAll(
		SENT(name),
		AWAY(name)
	);
	script({ type: 'application/ogygia-page' }, text);
}

/** The page's context root holding `values`, its wired values of the class `name` named away. */
function context_root(name: string, values: Record<string, unknown>): void {
	const text = serialize_provided_context(new Map(Object.entries(values)))!.replaceAll(
		SENT(name),
		AWAY(name)
	);
	script({ type: 'application/ogygia-ctx', 'data-ogygia-provide-page': '' }, text);
}

const decoders = transport_decoders as Record<string, (v: never) => unknown>;
const unmark: Array<() => void> = [];
beforeEach(() => {
	decoders[REF_WIRE_KEY] = ref_reviver(true) as (v: never) => unknown;
	prepare_spa_document();
	document.dispatchEvent(new Event('og:after-swap'));
	unmark.push(mark_live_head());
});
afterEach(() => {
	delete decoders[REF_WIRE_KEY];
	for (const el of placed.splice(0)) el.remove();
	for (const undo of unmark.splice(0)) undo();
});

it('a page seed whose class was given up reads with that value missing, and the rest of it', () => {
	const Stamp = wired(SENT('seed-gone'));
	seed('seed-gone', { stamp: new Stamp('live'), round: 'a' });
	note_class_download(away_path('seed-gone'), DROPPED);
	give_up_class(AWAY('seed-gone'), 'failed', null);

	seed_page_once();
	expect(page_state.data).toEqual({ stamp: undefined, round: 'a' });
});

it('a page context root whose class was given up reads with that value missing, and the rest of it', () => {
	const Stamp = wired(SENT('ctx-gone'));
	context_root('ctx-gone', { stamp: new Stamp('context'), theme: 'dark' });
	note_class_download(away_path('ctx-gone'), DROPPED);
	give_up_class(AWAY('ctx-gone'), 'failed', null);

	const read = collect_provided_context(null);
	expect(read?.get('stamp')).toBeUndefined();
	expect(read?.get('theme')).toBe('dark');
});

it('a page context root whose class the page never gave up reads as before: its decode fails, and provides nothing', () => {
	const Stamp = wired(SENT('ctx-kept'));
	context_root('ctx-kept', { stamp: new Stamp('context'), theme: 'dark' });

	expect(collect_provided_context(null)?.get('theme')).toBeUndefined();
});

it('a class given up as dropped is given up while its page lasts, then tried again; one that failed with an answer stays given up', () => {
	const page = rootLife();
	expect(give_up_class('test/given-dropped#A', 'dropped', page)).toBe(true);
	expect(give_up_class('test/given-dropped#B', 'dropped', page), 'its module, once').toBe(false);
	expect(class_given_up('test/given-dropped#A')).toBe(true);
	expect(give_up_class('test/given-failed#A', 'failed', null)).toBe(true);
	page.close();
	expect(class_given_up('test/given-dropped#A'), 'the next page tries it afresh').toBe(false);
	expect(class_given_up('test/given-failed#A')).toBe(true);
	const next = rootLife();
	expect(give_up_class('test/given-dropped#A', 'dropped', next), 'and says it again').toBe(true);
	next.close();
});
