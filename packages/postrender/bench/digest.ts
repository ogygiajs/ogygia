// A stored page's etag is a WebCrypto SHA-256 (`entry.ts`), and Node runs `crypto.subtle.digest` on
// the libuv thread pool: its promise settles on a real event-loop turn that Heisenbench's fake loop
// does not control. On a loaded machine (the gate runs bench files in parallel) the pool can take
// longer than the runner's idle limit, and the case is cut off as "never finished". The bench
// computes the same SHA-256 in-process instead, so a stored page settles in microtasks only.
import { createHash } from 'node:crypto';

/** Runs `f` with `crypto.subtle.digest('SHA-256', …)` answered in-process, then puts it back. */
export async function inline_digest<T>(f: () => Promise<T>): Promise<T> {
	const subtle = crypto.subtle as SubtleCrypto & { digest: SubtleCrypto['digest'] };
	const had = Object.hasOwn(subtle, 'digest');
	const own = subtle.digest;
	subtle.digest = async (algorithm, data) => {
		if (algorithm !== 'SHA-256') return own.call(subtle, algorithm, data);
		const view = ArrayBuffer.isView(data)
			? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
			: new Uint8Array(data);
		const out = createHash('sha256').update(view).digest();
		return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer;
	};
	try {
		return await f();
	} finally {
		if (had) subtle.digest = own;
		else delete (subtle as Partial<SubtleCrypto>).digest;
	}
}
