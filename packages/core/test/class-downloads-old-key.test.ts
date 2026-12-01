// The record of class downloads (class-downloads.ts) beside a 0.17 copy of ogygia on the same page
// (a federated host and remote): 0.17 keeps a `Map` of failures under `ogygia.class-downloads`.
// Its own file: the record is made once, when the module first reads it.
import { expect, test } from 'vitest';

const OLD_KEY = Symbol.for('ogygia.class-downloads');
const old = new Map<string, unknown>([['app/old', new Error('0.17 noted it')]]);
(globalThis as Record<symbol, unknown>)[OLD_KEY] = old;

const { class_download_failure, class_given_up, give_up_class, note_class_download } =
	await import('../src/class-downloads.ts');

test('a 0.17 copy’s Map under the old key does not break the record, and the record leaves it as it was', () => {
	const failure = new Error('app/new did not download');
	note_class_download('app/new', failure);
	expect(class_download_failure('app/new#Stamp')).toBe(failure);
	expect(give_up_class('app/new#Stamp', 'failed', null)).toBe(true);
	expect(class_given_up('app/new#Stamp')).toBe(true);
	note_class_download('app/new', undefined);
	expect(class_given_up('app/new#Stamp')).toBe(false);
	expect((globalThis as Record<symbol, unknown>)[OLD_KEY], 'the old key holds its Map').toBe(old);
	expect([...old.keys()], 'and the Map holds only what 0.17 wrote').toEqual(['app/old']);
});
