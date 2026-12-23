/**
 * `node:crypto` for anumana (./server.ts): digests that are the same for the same input
 * (FNV-1a, not a cryptographic hash), keys that are what they were made from, and random bytes
 * that are all zero. A model whose rules read a signature or a secret needs the real module.
 */

// oxlint-disable-next-line ogygia/one-hash -- node:crypto's stand-in for the models' loader: config depends on no package, and no digest here leaves the model
const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

type Data = string | ArrayBufferView | ArrayBuffer;

function bytes_of(data: Data): Uint8Array {
	if (typeof data === 'string') return new TextEncoder().encode(data);
	if (data instanceof ArrayBuffer) return new Uint8Array(data);
	return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
}

/** Four FNV-1a lanes, so a digest is 32 hex characters, as long as an MD5's. */
class Digest {
	#lanes = [FNV_OFFSET, FNV_OFFSET ^ 1, FNV_OFFSET ^ 2, FNV_OFFSET ^ 3];

	update(data: Data): this {
		for (const byte of bytes_of(data)) {
			for (let i = 0; i < this.#lanes.length; i++)
				this.#lanes[i] = Math.imul(this.#lanes[i]! ^ byte, FNV_PRIME) >>> 0;
		}
		return this;
	}

	digest(encoding?: string): string | Uint8Array {
		const hex = this.#lanes.map(Digest.#hex).join('');
		if (encoding === undefined) return Uint8Array.from(hex.match(/../g)!.map(Digest.#byte));
		return encoding === 'base64url' || encoding === 'base64' ? btoa(hex) : hex;
	}

	static #hex(this: void, lane: number): string {
		return lane.toString(16).padStart(8, '0');
	}

	static #byte(this: void, pair: string): number {
		return parseInt(pair, 16);
	}
}

export function createHash(_algorithm: string): Digest {
	return new Digest();
}

export function createHmac(_algorithm: string, key: Data | KeyObject): Digest {
	return new Digest().update(key instanceof KeyObject ? key.key : key);
}

export class KeyObject {
	readonly key: Data;

	constructor(key: Data) {
		this.key = key;
	}
}

export function createSecretKey(key: Data): KeyObject {
	return new KeyObject(key);
}

export function hkdfSync(_digest: string, key: Data | KeyObject, ..._rest: unknown[]): ArrayBuffer {
	const out = createHmac('sha256', key).digest() as Uint8Array;
	return out.buffer as ArrayBuffer;
}

export function randomBytes(size: number): Uint8Array {
	return new Uint8Array(size);
}

export function timingSafeEqual(a: ArrayBufferView, b: ArrayBufferView): boolean {
	const x = bytes_of(a);
	const y = bytes_of(b);
	return x.length === y.length && x.every(same_at, y);
}

function same_at(this: Uint8Array, byte: number, i: number): boolean {
	return this[i] === byte;
}
