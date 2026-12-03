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
import { runtime_session } from '../../src/runtime/session.ts';
import { seed_once } from '../../src/runtime/remote-seeds.ts';
import { query_responses } from '../../src/shims/kit-remote/client-stub.ts';
import { create_deferred } from '../../src/runtime/page-defer.ts';
import { PAGE_DEFER_GLOBAL } from '../../src/page-defer.ts';
import { publish_kit_page, unpublish_kit_page } from './_kit-thread.svelte.ts';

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

/** What reading `read` throws: `null` when it reads. */
function thrown_by(read: () => unknown): { code?: unknown; cause?: unknown } | null {
	try {
		read();
		return null;
	} catch (error) {
		return error as { code?: unknown; cause?: unknown };
	}
}

/** `value` is a page value whose class did not load: any use of it throws the decode's
 *  `transportable_class_missing`, with the class's failed download as its cause. */
function fails_when_read(value: unknown, cause: unknown = DROPPED): void {
	expect(value, 'the value is there, failed, not missing').not.toBeUndefined();
	const v = value as { label?: unknown };
	for (const use of [() => v.label, () => 'label' in v, () => Object.keys(v)]) {
		const error = thrown_by(use);
		expect(error?.code).toBe('transportable_class_missing');
		expect(error?.cause).toBe(cause);
	}
}

it('a page seed whose class was given up fails only where that value is read: the rest of it reads (#2296)', () => {
	const Stamp = wired(SENT('seed-gone'));
	seed('seed-gone', { stamp: new Stamp('live'), round: 'a' });
	note_class_download(away_path('seed-gone'), DROPPED);
	give_up_class(AWAY('seed-gone'), 'failed', null);

	seed_page_once();
	const data = page_state.data as { stamp?: unknown; round?: unknown };
	expect(data.round).toBe('a');
	fails_when_read(data.stamp);
});

it('a page context root whose class was given up fails only where that value is read: the other keys read (#2296)', () => {
	const Stamp = wired(SENT('ctx-gone'));
	context_root('ctx-gone', { stamp: new Stamp('context'), theme: 'dark' });
	note_class_download(away_path('ctx-gone'), DROPPED);
	give_up_class(AWAY('ctx-gone'), 'failed', null);

	const read = collect_provided_context(null);
	expect(read?.get('theme')).toBe('dark');
	fails_when_read(read?.get('stamp'));
});

it('a page context root whose class no page gave up still provides its other keys: only the value that holds it fails when read (#2296, #2326)', () => {
	const Stamp = wired(SENT('ctx-kept'));
	context_root('ctx-kept', { stamp: new Stamp('context'), theme: 'dark' });

	const read = collect_provided_context(null);
	expect(read?.get('theme')).toBe('dark');
	const stamp = read?.get('stamp') as { label?: unknown };
	const error = thrown_by(() => stamp.label);
	expect(error?.code).toBe('transportable_class_missing');
});

it('in dev, a page value whose class no region imports (never loaded, never failed) is said once, coded, however often it is decoded (#2296)', () => {
	const Stamp = wired(SENT('unimported'));
	const warned: unknown[] = [];
	const warn = console.warn;
	console.warn = (...args: unknown[]) => void warned.push(...args);
	try {
		context_root('unimported', { stamp: new Stamp('a'), theme: 'dark' });
		const first = collect_provided_context(null);
		const again = collect_provided_context(null);
		expect(first?.get('theme')).toBe('dark');
		expect(again?.get('theme')).toBe('dark');
	} finally {
		console.warn = warn;
	}
	const said = warned.filter(
		(w) => (w as { code?: unknown } | null)?.code === 'transportable_class_missing'
	);
	expect(said, 'said once').toHaveLength(1);
	expect((said[0] as Error).cause, 'no download failed: no region imports it').toBeUndefined();
});

it('a page context root whose decode fails for another reason than a class provides nothing, as before', () => {
	script(
		{ type: 'application/ogygia-ctx', 'data-ogygia-provide-page': '' },
		'[{"theme":1,"other":5},["OgygiaRef",2],{"k":3,"i":4},"no-such-kind","x1","dark"]'
	);

	expect(collect_provided_context(null)?.get('other')).toBeUndefined();
});

it('a class a navigation still in flight gave up is not read as given up by the page on screen: its value fails when read, with its own cause (#2326)', () => {
	const Stamp = wired(SENT('nav-held'));
	context_root('nav-held', { stamp: new Stamp('context'), theme: 'dark' });
	const navigation = rootLife();
	note_class_download(away_path('nav-held'), DROPPED);
	give_up_class(AWAY('nav-held'), 'dropped', navigation);

	const read = collect_provided_context(null);
	expect(read?.get('theme')).toBe('dark');
	fails_when_read(read?.get('stamp'));
	navigation.close();
});

it('page facts holding a class that was given up merge the other facts, and that value fails when read (#2303)', () => {
	const Stamp = wired(SENT('facts-gone'));
	seed('facts-gone', { round: 'a' });
	seed_page_once();
	note_class_download(away_path('facts-gone'), DROPPED);
	give_up_class(AWAY('facts-gone'), 'failed', null);
	runtime_session.visit.facts.push(
		stringify(
			{ stamp: new Stamp('fact'), fresh: 'b' },
			{ [REF_WIRE_KEY]: ref_reducer() }
		).replaceAll(SENT('facts-gone'), AWAY('facts-gone'))
	);

	seed_page_once();
	const data = page_state.data as { stamp?: unknown; round?: unknown; fresh?: unknown };
	expect(data.round).toBe('a');
	expect(data.fresh, 'the fact beside it is not lost').toBe('b');
	fails_when_read(data.stamp);
});

it('on a Kit page, page facts holding the same failed value as the page data name no key as newer: a failed value is compared without being read (#2303)', () => {
	const Stamp = wired(SENT('facts-kit'));
	seed('facts-kit', { stamp: new Stamp('seed'), fresh: 'b' });
	note_class_download(away_path('facts-kit'), DROPPED);
	give_up_class(AWAY('facts-kit'), 'failed', null);
	seed_page_once();
	publish_kit_page({ ...(page_state.data as Record<string, unknown>) });
	const warns: string[] = [];
	const real_warn = console.warn;
	console.warn = (...args: unknown[]) => warns.push(args.map(String).join(' '));
	try {
		runtime_session.visit.facts.push(
			stringify(
				{ stamp: new Stamp('fact'), fresh: 'b' },
				{ [REF_WIRE_KEY]: ref_reducer() }
			).replaceAll(SENT('facts-kit'), AWAY('facts-kit'))
		);
		seed_page_once();
	} finally {
		console.warn = real_warn;
		unpublish_kit_page();
	}
	expect(warns.filter((w) => w.includes('region_newer_page_data'))).toEqual([]);
});

it('a remote seed holding a class that was given up seeds every other query, and that one fails when read (#2303)', () => {
	const Stamp = wired(SENT('remote-gone'));
	note_class_download(away_path('remote-gone'), DROPPED);
	give_up_class(AWAY('remote-gone'), 'failed', null);
	script(
		{ type: 'application/ogygia-remote' },
		stringify(
			{ q: { 'q/stamp': new Stamp('remote'), 'q/plain': 'kept' } },
			{ [REF_WIRE_KEY]: ref_reducer() }
		).replaceAll(SENT('remote-gone'), AWAY('remote-gone'))
	);

	seed_once();
	try {
		expect(query_responses['q/plain'], 'the query beside it is seeded').toBe('kept');
		fails_when_read(query_responses['q/stamp']);
	} finally {
		for (const k in query_responses) delete query_responses[k];
	}
});

it('a streamed page value holding a class that was given up resolves with the rest of it, and that value fails when read (#2326)', async () => {
	const Stamp = wired(SENT('streamed-gone'));
	seed('streamed-gone', { round: 'a' });
	seed_page_once();
	note_class_download(away_path('streamed-gone'), DROPPED);
	give_up_class(AWAY('streamed-gone'), 'failed', null);
	(globalThis as unknown as Record<string, (i: number, o: boolean, e: string) => void>)[
		PAGE_DEFER_GLOBAL
	](
		2326,
		true,
		stringify(
			{ stamp: new Stamp('streamed'), fresh: 'b' },
			{ [REF_WIRE_KEY]: ref_reducer() }
		).replaceAll(SENT('streamed-gone'), AWAY('streamed-gone'))
	);

	const value = (await create_deferred(2326)) as { stamp?: unknown; fresh?: unknown } | null;
	expect(value?.fresh, 'the value beside it is not lost').toBe('b');
	fails_when_read(value?.stamp);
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
