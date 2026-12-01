/**
 * `memo(key, make)`: bytes a build makes once and reads back on every build after, kept by key in
 * the build cache's file store (`node_modules/.ogygia/memo/`, a `FileStore`, ./store.ts).
 *
 *   import { memo } from 'ogygia/memo';
 *   const png = await memo(['card', post.slug, post.title, TEMPLATE_VERSION], () => draw(post));
 *
 * A kept entry is its bytes behind a head that names its key and their hash: an entry whose head
 * does not match (a torn or changed file, another key's file) is a miss, made again and written
 * over. Every caller of one key while it is made shares one run of `make` (`flights()`); a run that
 * fails is never kept, and the next call runs `make` again. With no cache folder (a read-only
 * install) each call runs `make`, still shared while it runs. Server and build only (Node).
 *
 * @packageDocumentation
 */
import crypto from 'node:crypto';
import { flights, STALE } from '@ogygia/machine';
import { BuildCache } from './build-cache.ts';
import { OgygiaError } from './memo-messages.ts';
import { FileStore } from './store.ts';

/** What names a memo's bytes: a string, or a list of strings and bytes. Put in it everything the
 *  bytes are made from (the inputs, a hash of the template, a version you raise when the way they
 *  are made changes): an entry is read back whenever the key is the same. */
export type MemoKey = string | readonly (string | Uint8Array)[];

const MEMO_MAX: number = 1024 * 1024 * 1024;

const FORMAT = 'ogygia-memo-1';
const MAGIC: Uint8Array = new TextEncoder().encode('ogmemo01');
const HASH = 32;
const HEAD = MAGIC.length + HASH + HASH;

const memo_cache = new BuildCache<never>('memo');

interface Ask {
	id: string;
	make: () => Uint8Array | Promise<Uint8Array>;
}

const runs = flights.keyed<Ask>()({
	name: 'build memo',
	key: ['id'],
	ignore: { make: 'every caller of one key makes the same bytes: the key names them' },
	keep: 0,
	run: ({ id, make }: Ask): Promise<Uint8Array> => kept_or_made(id, make)
});

/** The bytes `make` makes, kept on disk by `key`: read back when an entry of `key` is kept, else
 *  made (once for every caller of `key` at the time), kept, and given. A `make` that fails, or that
 *  gives anything but a `Uint8Array` (`memo_not_bytes`), fails every caller that shared its run, and
 *  nothing is kept. Each caller gets its own copy of the bytes. */
export async function memo(
	key: MemoKey,
	make: () => Uint8Array | Promise<Uint8Array>
): Promise<Uint8Array> {
	const got = await runs.get({ id: hash_of_key(key), make });
	if (got === STALE) throw new OgygiaError('memo_stale');
	return got.slice();
}

function hash_of_key(key: MemoKey): string {
	const h = crypto.createHash('sha256').update(FORMAT);
	for (const part of typeof key === 'string' ? [key] : key) {
		const bytes = typeof part === 'string' ? Buffer.from(part, 'utf8') : part;
		const head = Buffer.alloc(9);
		head.writeUInt8(typeof part === 'string' ? 0 : 1, 0);
		head.writeBigUInt64BE(BigInt(bytes.byteLength), 1);
		h.update(head).update(bytes);
	}
	return h.digest('hex');
}

function sha256(bytes: Uint8Array): Buffer {
	return crypto.createHash('sha256').update(bytes).digest();
}

function store(): FileStore | null {
	const dir = memo_cache.dir();
	return dir === null ? null : FileStore.shared(dir, MEMO_MAX);
}

function checked_body(id: string, entry: Uint8Array): Uint8Array | null {
	if (entry.byteLength < HEAD) return null;
	const at = Buffer.from(entry.buffer, entry.byteOffset, entry.byteLength);
	if (!at.subarray(0, MAGIC.length).equals(MAGIC)) return null;
	if (!at.subarray(MAGIC.length, MAGIC.length + HASH).equals(Buffer.from(id, 'hex'))) return null;
	const body = entry.subarray(HEAD);
	return at.subarray(MAGIC.length + HASH, HEAD).equals(sha256(body)) ? body : null;
}

function sealed(id: string, body: Uint8Array): Uint8Array {
	const entry = new Uint8Array(HEAD + body.byteLength);
	entry.set(MAGIC, 0);
	entry.set(Buffer.from(id, 'hex'), MAGIC.length);
	entry.set(sha256(body), MAGIC.length + HASH);
	entry.set(body, HEAD);
	return entry;
}

async function kept_or_made(
	id: string,
	make: () => Uint8Array | Promise<Uint8Array>
): Promise<Uint8Array> {
	const files = store();
	const entry = files === null ? null : await files.read(id);
	const kept = entry === null ? null : checked_body(id, entry);
	if (kept !== null) return kept;
	const made: unknown = await make();
	if (!(made instanceof Uint8Array))
		throw new OgygiaError('memo_not_bytes', { got: kind_of(made) });
	if (files !== null) await files.keep(id, sealed(id, made));
	return made;
}

function kind_of(value: unknown): string {
	if (value === null) return 'null';
	if (typeof value !== 'object') return typeof value;
	return value.constructor?.name ?? 'an object';
}
