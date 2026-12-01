// A class in the page seed or a provided context whose module did not load (#2289). While the
// failure can heal, its decode throws a PageValueUnread to the wake, which tries again on its code's
// rule, and nothing keeps the seed or the context as read. Once the class is given up (said once),
// both read with its values missing: no region fails for a value only some of them read.
import { afterEach, beforeEach, expect, it } from 'vitest';
import { stringify } from 'devalue';
import { link_boot } from '../../src/runtime/boot-link.ts';
import { init } from '../../src/runtime/lazy-link.ts';
import { load_devalue } from '../../src/runtime/devalue-lane.ts';
import { prepare_spa_document, seed_page_once } from '../../src/runtime/seeds.ts';
import { transport_decoders } from '../../src/runtime/app-transport.ts';
import { page_state } from '../../src/shims/page-store.svelte.ts';
import { collect_provided_context, serialize_provided_context } from '../../src/context-bridge.ts';
import { __register_transportable, register_wire_kind, wire } from '../../src/live-transport.ts';
import { REF_WIRE_KEY, ref_reducer, ref_reviver } from '../../src/ref.ts';
import { give_up_class, note_class_download, PageValueUnread } from '../../src/class-downloads.ts';
import { failed_download } from '../../src/runtime/import-again.ts';
import { create_deferred } from '../../src/runtime/page-defer.ts';
import { PAGE_DEFER_KEY } from '../../src/page-defer.ts';
import { TEST_MARK, mark_live_head } from './_response-mark.ts';

init(link_boot());
register_wire_kind();
// (a seed with a custom type takes devalue's lane: the boot loads it before a wake reads the seed)
await load_devalue();

/** A dropped download, in Chromium's words. */
const DROPPED = new TypeError(
	'Failed to fetch dynamically imported module: https://example.com/_app/stamp.js'
);

/** How many times each test class's codec decoded. */
const decoded = new Map<string, number>();

/** A wired class, registered under `tag`. */
function wired(tag: string) {
	class Stamp {
		static [wire] = {
			encode: (s: Stamp) => s.label,
			decode: (label: string) => {
				decoded.set(tag, (decoded.get(tag) ?? 0) + 1);
				return new Stamp(label);
			}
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

function thrown_by(run: () => unknown): unknown {
	try {
		run();
	} catch (error) {
		return error;
	}
	return null;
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

it('a page seed whose class dropped throws a PageValueUnread to the wake, and is read again by the next one', () => {
	const Stamp = wired(SENT('seed-heal'));
	seed('seed-heal', { stamp: new Stamp('live'), round: 'a' });
	note_class_download(away_path('seed-heal'), DROPPED);

	const thrown = thrown_by(() => seed_page_once());
	expect(thrown).toBeInstanceOf(PageValueUnread);
	expect((thrown as PageValueUnread).tag).toBe(AWAY('seed-heal'));
	expect(failed_download(thrown)).toBe(DROPPED);
	expect(page_state.data).toEqual({});

	wired(AWAY('seed-heal'));
	note_class_download(away_path('seed-heal'), undefined);
	seed_page_once();
	expect((page_state.data as { stamp?: { label: string } }).stamp?.label).toBe('live');
});

it('a page seed whose class was given up reads with that value missing, and the rest of it', () => {
	const Stamp = wired(SENT('seed-gone'));
	seed('seed-gone', { stamp: new Stamp('live'), round: 'a' });
	note_class_download(away_path('seed-gone'), DROPPED);
	give_up_class(AWAY('seed-gone'), 'dropped');

	seed_page_once();
	expect(page_state.data).toEqual({ stamp: undefined, round: 'a' });
});

it('a page context root whose class dropped throws a PageValueUnread to the wake, and is read again by the next one', () => {
	const Stamp = wired(SENT('ctx-heal'));
	context_root('ctx-heal', { stamp: new Stamp('context'), theme: 'dark' });
	note_class_download(away_path('ctx-heal'), DROPPED);

	const thrown = thrown_by(() => collect_provided_context(null));
	expect(thrown).toBeInstanceOf(PageValueUnread);
	expect(failed_download(thrown)).toBe(DROPPED);

	wired(AWAY('ctx-heal'));
	note_class_download(away_path('ctx-heal'), undefined);
	const read = collect_provided_context(null);
	expect((read?.get('stamp') as { label: string } | undefined)?.label).toBe('context');
	expect(read?.get('theme')).toBe('dark');
});

it('a page context root whose class was given up reads with that value missing, and the rest of it', () => {
	const Stamp = wired(SENT('ctx-gone'));
	context_root('ctx-gone', { stamp: new Stamp('context'), theme: 'dark' });
	note_class_download(away_path('ctx-gone'), DROPPED);
	give_up_class(AWAY('ctx-gone'), 'answered');

	const read = collect_provided_context(null);
	expect(read?.get('stamp')).toBeUndefined();
	expect(read?.get('theme')).toBe('dark');
});

it('a context root a failed class stopped halfway, read again: each value it read before is decoded once, the same instance', () => {
	const Kept = wired('test/class-download-kept#Stamp');
	const Stamp = wired(SENT('ctx-half'));
	context_root('ctx-half', { kept: new Kept('first'), stamp: new Stamp('context') });
	note_class_download(away_path('ctx-half'), DROPPED);
	const before = decoded.get('test/class-download-kept#Stamp') ?? 0;

	expect(thrown_by(() => collect_provided_context(null))).toBeInstanceOf(PageValueUnread);
	wired(AWAY('ctx-half'));
	note_class_download(away_path('ctx-half'), undefined);
	const first = collect_provided_context(null)?.get('kept');
	document.dispatchEvent(new Event('og:after-swap'));
	const again = collect_provided_context(null)?.get('kept');

	expect(decoded.get('test/class-download-kept#Stamp')! - before).toBe(1);
	expect(again).toBe(first);
});

it('a seed a failed class stopped halfway, read again: its streamed value is the one promise, and its wired values decode once', () => {
	const Kept = wired('test/class-download-seed-kept#Stamp');
	const Stamp = wired(SENT('seed-half'));
	const LATER = { streamed: true };
	const text = stringify(
		{ data: { kept: new Kept('first'), stamp: new Stamp('seed'), later: LATER } },
		{
			[REF_WIRE_KEY]: ref_reducer(),
			[PAGE_DEFER_KEY]: (v: unknown) => (v === LATER ? [7] : undefined)
		}
	).replaceAll(SENT('seed-half'), AWAY('seed-half'));
	script({ type: 'application/ogygia-page' }, text);
	note_class_download(away_path('seed-half'), DROPPED);
	const before = decoded.get('test/class-download-seed-kept#Stamp') ?? 0;

	expect(thrown_by(() => seed_page_once())).toBeInstanceOf(PageValueUnread);
	wired(AWAY('seed-half'));
	note_class_download(away_path('seed-half'), undefined);
	seed_page_once();

	const data = page_state.data as { kept: unknown; later: unknown };
	expect(decoded.get('test/class-download-seed-kept#Stamp')! - before).toBe(1);
	expect(data.later).toBe(create_deferred(7));
});
