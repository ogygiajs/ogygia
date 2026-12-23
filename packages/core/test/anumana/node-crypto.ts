/**
 * What core's server reads from `node:crypto`, for its anumana models: anumana loads no Node module
 * that no plugin stands for. The page lookups name a page's facts and sign capabilities with these,
 * and no model compares a digest or a signature with anything but another made here, so each digest
 * is a plain string hash of what went in (FNV-1a, 32 bits, as hex), not SHA-256.
 */

/** FNV-1a over `text`, as 8 hex digits. */
function fnv(text: string): string {
	let h = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
	return h.toString(16).padStart(8, '0');
}

/** A hash or an HMAC: what was fed to it, hashed once it is read. */
class Digest {
	#text: string;

	constructor(key: string) {
		this.#text = key;
	}

	update(data: string | Uint8Array): this {
		this.#text += typeof data === 'string' ? data : Buffer.from(data).toString('hex');
		return this;
	}

	digest(encoding?: string): string | Buffer {
		const hex = fnv(this.#text);
		return encoding === undefined ? Buffer.from(hex, 'hex') : hex;
	}
}

/** A secret key: its bytes. */
export interface KeyObject {
	readonly bytes: Buffer;
}

export function createHash(_algorithm: string): Digest {
	return new Digest('');
}

export function createHmac(_algorithm: string, key: string | Uint8Array | KeyObject): Digest {
	const bytes = typeof key === 'string' ? Buffer.from(key) : 'bytes' in key ? key.bytes : key;
	return new Digest(Buffer.from(bytes).toString('hex'));
}

export function createSecretKey(key: Uint8Array): KeyObject {
	return { bytes: Buffer.from(key) };
}

export function hkdfSync(
	_digest: string,
	key: Uint8Array | KeyObject,
	salt: Uint8Array | string,
	info: Uint8Array | string,
	length: number
): ArrayBuffer {
	const bytes = 'bytes' in key ? key.bytes : Buffer.from(key);
	const seed = fnv(`${bytes.toString('hex')}:${String(salt)}:${String(info)}`);
	const out = new Uint8Array(length);
	for (let i = 0; i < length; i++)
		out[i] = parseInt(seed.slice((i * 2) % 8, ((i * 2) % 8) + 2), 16);
	return out.buffer;
}

export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
	return a.length === b.length && Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;
}
