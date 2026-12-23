/**
 * Svelte's server `crypto.js` for anumana (./server.ts): the same `sha256` and `base64_encode`,
 * over the `node:crypto` stand-in. Svelte's own loads `node:crypto` through an `import()` of a
 * name it is handed, which anumana refuses while modules load.
 */
import { createHash } from './crypto.ts';

export async function sha256(data: string): Promise<string> {
	return base64_encode(createHash('sha256').update(data).digest() as Uint8Array);
}

export function base64_encode(bytes: Uint8Array): string {
	let binary = '';
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary);
}
