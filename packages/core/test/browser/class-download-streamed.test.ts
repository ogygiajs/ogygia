// A streamed page value (a promise in page data, resolved by a later script) holding a wired class
// that no island has loaded yet: the page loads its class before the value is read, as it does the
// seed's (#2326). Its own file: the class loaders are read once, when the runtime loads.
import { expect, test } from 'vitest';
import { stringify } from 'devalue';
import { wire_loaders } from '../_stubs/region.transportables.ts';

const TAG = 'test/streamed-class#Stamp';
const loaded: string[] = [];
wire_loaders['test/streamed-class'] = [
	async () => {
		loaded.push('test/streamed-class');
		const { __register_transportable, wire } = await import('../../src/live-transport.ts');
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
		__register_transportable(TAG, Stamp);
	},
	null,
	import.meta.url
];
const LATE = 'test/streamed-late#Stamp';
wire_loaders['test/streamed-late'] = [
	async () => {
		loaded.push('test/streamed-late');
	},
	null,
	import.meta.url
];

const SLOW = 'test/streamed-slow#Stamp';
let let_slow_load: () => void = () => {};
const slow_load = new Promise<void>((resolve) => (let_slow_load = resolve));
wire_loaders['test/streamed-slow'] = [
	async () => {
		loaded.push('test/streamed-slow');
		await slow_load;
	},
	null,
	import.meta.url
];

const { link_boot } = await import('../../src/runtime/boot-link.ts');
const { init } = await import('../../src/runtime/lazy-link.ts');
const { load_devalue } = await import('../../src/runtime/devalue-lane.ts');
const { prepare_spa_document, seed_page_once } = await import('../../src/runtime/seeds.ts');
const { transport_decoders } = await import('../../src/runtime/app-transport.ts');
const { register_wire_kind, __register_transportable, wire } =
	await import('../../src/live-transport.ts');
const { REF_WIRE_KEY, ref_reducer, ref_reviver } = await import('../../src/ref.ts');
const { give_up_class, note_class_download } = await import('../../src/class-downloads.ts');

/** The tag the server's class is sent under here, renamed to {@link TAG} on the way. */
const SENT = 'test/streamed-sent#Stamp';
class Sent {
	static [wire] = { encode: (s: Sent) => s.label, decode: (label: string) => new Sent(label) };
	readonly label: string;
	constructor(label: string) {
		this.label = label;
	}
}
__register_transportable(SENT, Sent);
const { create_deferred } = await import('../../src/runtime/page-defer.ts');
const { PAGE_DEFER_GLOBAL } = await import('../../src/page-defer.ts');
const { TEST_MARK, mark_live_head } = await import('./_response-mark.ts');

init(link_boot());
register_wire_kind();
await load_devalue();
(transport_decoders as Record<string, (v: never) => unknown>)[REF_WIRE_KEY] = ref_reviver(true) as (
	v: never
) => unknown;

test('a streamed page value holding a class no island loaded yet reads with its class: the page loads it first (#2326)', async () => {
	const unmark = mark_live_head();
	const seed = document.createElement('script');
	seed.type = 'application/ogygia-page';
	seed.setAttribute('data-og-mark', TEST_MARK);
	seed.textContent = stringify({ data: { round: 'a' } });
	document.body.append(seed);
	try {
		seed_page_once();
		(globalThis as unknown as Record<string, (i: number, o: boolean, e: string) => void>)[
			PAGE_DEFER_GLOBAL
		](
			7,
			true,
			stringify(
				{ stamp: new Sent('streamed'), fresh: 'b' },
				{ [REF_WIRE_KEY]: ref_reducer() }
			).replaceAll(SENT, TAG)
		);
		const value = (await create_deferred(7)) as { stamp?: { label?: unknown } } | null;
		expect(loaded, 'its class was loaded').toContain('test/streamed-class');
		expect(value?.stamp?.label).toBe('streamed');
	} finally {
		unmark();
		seed.remove();
	}
});

test('a streamed page value holding a class that was given up resolves with the rest of it, and that value fails when read (#2326)', async () => {
	const SENT_GONE = 'test/streamed-sent-gone#Stamp';
	const GONE = 'test/streamed-gone#Stamp';
	class Gone {
		static [wire] = { encode: (s: Gone) => s.label, decode: (label: string) => new Gone(label) };
		readonly label: string;
		constructor(label: string) {
			this.label = label;
		}
	}
	__register_transportable(SENT_GONE, Gone);
	const DROPPED = new TypeError('Failed to fetch dynamically imported module: gone.js');
	note_class_download('test/streamed-gone', DROPPED);
	give_up_class(GONE, 'failed', null);
	(globalThis as unknown as Record<string, (i: number, o: boolean, e: string) => void>)[
		PAGE_DEFER_GLOBAL
	](
		2326,
		true,
		stringify(
			{ stamp: new Gone('streamed'), fresh: 'b' },
			{ [REF_WIRE_KEY]: ref_reducer() }
		).replaceAll(SENT_GONE, GONE)
	);

	const value = (await create_deferred(2326)) as { stamp?: { label?: unknown }; fresh?: unknown };
	expect(value.fresh, 'the value beside it is not lost').toBe('b');
	let thrown: { code?: unknown; cause?: unknown } | null = null;
	try {
		const _label = value.stamp?.label;
	} catch (error) {
		thrown = error as { code?: unknown; cause?: unknown };
	}
	expect(thrown?.code, 'it fails when read').toBe('transportable_class_missing');
	expect(thrown?.cause).toBe(DROPPED);
});

test('a streamed value whose page a navigation swaps out while its class loads is never decoded and says nothing: it settles unresolved once the load ends (#2326)', async () => {
	const said: unknown[] = [];
	const error = console.error;
	const warn = console.warn;
	console.error = (...args: unknown[]) => void said.push(...args);
	console.warn = (...args: unknown[]) => void said.push(...args);
	try {
		(globalThis as unknown as Record<string, (i: number, o: boolean, e: string) => void>)[
			PAGE_DEFER_GLOBAL
		](
			9,
			true,
			stringify({ stamp: new Sent('slow') }, { [REF_WIRE_KEY]: ref_reducer() }).replaceAll(
				SENT,
				SLOW
			)
		);
		const value = create_deferred(9).then(
			(v) => ({ decoded: v }),
			(e: unknown) => ({ unresolved: (e as { code?: string }).code })
		);
		await expect.poll(() => loaded).toContain('test/streamed-slow');
		const { runtime_session } = await import('../../src/runtime/session.ts');
		prepare_spa_document(runtime_session.next_visit());
		let_slow_load();
		expect(await value, 'never decoded: its page ended while its class loaded').toEqual({
			unresolved: 'page_promise_unresolved'
		});
		await new Promise((r) => setTimeout(r, 50));
		expect(said.map(String), 'nothing said, not even a dev warning').toEqual([]);
	} finally {
		console.error = error;
		console.warn = warn;
	}
});

test('a streamed value of the page a navigation swapped out loads nothing for the page on screen, is never decoded and says nothing, not even a dev warning: the stream is its own document’s page’s (#2326)', async () => {
	const unmark = mark_live_head();
	const seed = document.createElement('script');
	seed.type = 'application/ogygia-page';
	seed.setAttribute('data-og-mark', TEST_MARK);
	seed.textContent = stringify({ data: { round: 'a' } });
	document.body.append(seed);
	const said: unknown[] = [];
	const error = console.error;
	const warn = console.warn;
	console.error = (...args: unknown[]) => void said.push(...args);
	console.warn = (...args: unknown[]) => void said.push(...args);
	try {
		seed_page_once();
		const { runtime_session } = await import('../../src/runtime/session.ts');
		prepare_spa_document(runtime_session.next_visit());
		(globalThis as unknown as Record<string, (i: number, o: boolean, e: string) => void>)[
			PAGE_DEFER_GLOBAL
		](
			8,
			true,
			stringify({ stamp: new Sent('late') }, { [REF_WIRE_KEY]: ref_reducer() }).replaceAll(
				SENT,
				LATE
			)
		);
		const value = await create_deferred(8).then(
			(v) => ({ decoded: v }),
			(e: unknown) => ({ unresolved: (e as { code?: string }).code })
		);
		await new Promise((r) => setTimeout(r, 50));
		expect(loaded, 'nothing loaded for the page on screen').not.toContain('test/streamed-late');
		expect(value, 'never decoded: its page is gone').toEqual({
			unresolved: 'page_promise_unresolved'
		});
		expect(said.map(String), 'nothing said, not even a dev warning').toEqual([]);
	} finally {
		console.error = error;
		console.warn = warn;
		unmark();
		seed.remove();
	}
});
