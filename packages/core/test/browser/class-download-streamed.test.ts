// A streamed page value (a promise in page data, resolved by a later script) holding a wired class
// that no island has loaded yet: the page loads its class before the value is read, as it does the
// seed's (#2326). Its own file: the class loaders are read once, when the runtime loads.
import { beforeAll, expect, test } from 'vitest';
import {
	__register_transportable,
	create_deferred,
	give_up_class,
	loaded,
	note_class_download,
	seed_the_page,
	Sent,
	SENT,
	stream,
	TAG,
	wire
} from './_streamed-class.ts';

beforeAll(() => seed_the_page());

test('a streamed page value holding a class no island loaded yet reads with its class: the page loads it first (#2326)', async () => {
	stream(7, { stamp: new Sent('streamed'), fresh: 'b' }, SENT, TAG);
	const value = (await create_deferred(7)) as { stamp?: { label?: unknown } } | null;
	expect(loaded, 'its class was loaded').toContain('test/streamed-class');
	expect(value?.stamp?.label).toBe('streamed');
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
	stream(2326, { stamp: new Gone('streamed'), fresh: 'b' }, SENT_GONE, GONE);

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
