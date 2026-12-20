import { stringify } from 'devalue';
import { wire_loaders } from '../_stubs/region.transportables.ts';

/** The classes the page has loaded, by their loader's key, in the order they loaded. */
export const loaded: string[] = [];

/** A class whose loader registers it under this tag. */
export const TAG = 'test/streamed-class#Stamp';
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

/** A class whose loader only notes that it ran. */
export const LATE = 'test/streamed-late#Stamp';
wire_loaders['test/streamed-late'] = [
	async () => {
		loaded.push('test/streamed-late');
	},
	null,
	import.meta.url
];

/** A class whose load ends only once {@link let_slow_load} is called. */
export const SLOW = 'test/streamed-slow#Stamp';
const slow_load = Promise.withResolvers<void>();
/** Ends the load of {@link SLOW}. */
export const let_slow_load = (): void => slow_load.resolve();
wire_loaders['test/streamed-slow'] = [
	async () => {
		loaded.push('test/streamed-slow');
		await slow_load.promise;
	},
	null,
	import.meta.url
];

const { link_boot } = await import('../../src/runtime/boot-link.ts');
const { init } = await import('../../src/runtime/lazy-link.ts');
const { load_devalue } = await import('../../src/runtime/devalue-lane.ts');
const { seed_page_once } = await import('../../src/runtime/seeds.ts');
/** The runtime's modules this file's tests read, loaded only once the class loaders above are set:
 *  the runtime reads them once, as it loads. */
export const { prepare_spa_document } = await import('../../src/runtime/seeds.ts');
export const { runtime_session } = await import('../../src/runtime/session.ts');
export const { create_deferred } = await import('../../src/runtime/page-defer.ts');
export const { give_up_class, note_class_download } = await import('../../src/class-downloads.ts');
const { transport_decoders } = await import('../../src/runtime/app-transport.ts');
const { register_wire_kind } = await import('../../src/live-transport.ts');
export const { __register_transportable, wire } = await import('../../src/live-transport.ts');
const { REF_WIRE_KEY, ref_reducer, ref_reviver } = await import('../../src/ref.ts');
const { PAGE_DEFER_GLOBAL } = await import('../../src/page-defer.ts');
const { TEST_MARK, mark_live_head } = await import('./_response-mark.ts');

/** The tag the server's class is sent under, renamed to the tag a test reads on the way. */
export const SENT = 'test/streamed-sent#Stamp';
/** The server's class. */
export class Sent {
	static [wire] = { encode: (s: Sent) => s.label, decode: (label: string) => new Sent(label) };
	readonly label: string;
	constructor(label: string) {
		this.label = label;
	}
}
__register_transportable(SENT, Sent);

init(link_boot());
register_wire_kind();
await load_devalue();
(transport_decoders as Record<string, (v: never) => unknown>)[REF_WIRE_KEY] = ref_reviver(true) as (
	v: never
) => unknown;

/** The page's seed, read as the runtime reads it once per page: it puts in the page's resolve
 *  script (`PAGE_DEFER_GLOBAL`), which the server's stream calls. */
export function seed_the_page(): void {
	const unmark = mark_live_head();
	const seed = document.createElement('script');
	seed.type = 'application/ogygia-page';
	seed.setAttribute('data-og-mark', TEST_MARK);
	seed.textContent = stringify({ data: { round: 'a' } });
	document.body.append(seed);
	try {
		seed_page_once();
	} finally {
		unmark();
		seed.remove();
	}
}

/** The server's stream settling page promise `id` with `value`, its class `from` sent as `to`. */
export function stream(id: number, value: unknown, from: string, to: string): void {
	(globalThis as unknown as Record<string, (i: number, o: boolean, e: string) => void>)[
		PAGE_DEFER_GLOBAL
	](id, true, stringify(value, { [REF_WIRE_KEY]: ref_reducer() }).replaceAll(from, to));
}
