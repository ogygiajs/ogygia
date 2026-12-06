import {
	noting_reads,
	reads_of_request,
	WATCH_KEY,
	type CookieReads
} from '../src/cookie-reads.ts';

/** A render's event, as Kit hands it to a handle: the request, and cookies read off its header
 *  (the first of a name wins, as Kit's parser keeps it). */
export function event(request: Request) {
	const jar = new Map<string, string>();
	for (const part of (Headers.prototype.get.call(request.headers, 'cookie') ?? '').split(';')) {
		const eq = part.indexOf('=');
		const name = part.slice(0, eq).trim();
		if (eq !== -1 && !jar.has(name)) jar.set(name, part.slice(eq + 1).trim());
	}
	return {
		request,
		cookies: {
			get: (name: string) => jar.get(name),
			getAll: () => [...jar].map(([name, value]) => ({ name, value }))
		}
	};
}

export type Ev = ReturnType<typeof event>;

/** A request to `path` for a visitor with `cookie` ('' for none). */
export const ask = (cookie: string, path = '/p'): Request =>
	new Request(`https://app.test${path}`, cookie === '' ? {} : { headers: { cookie } });

/** Answers `request` as a simulated server does, with an app whose first handle hands its event
 *  over (`watched`), rendering `body`; the answer's reads. */
export async function answer(
	request: Request,
	body: (e: Ev) => Promise<string> | string,
	watched = true
): Promise<{ out: string; reads: CookieReads }> {
	const e = event(request);
	const out = await noting_reads(request, async () => {
		if (watched) (globalThis as unknown as Record<string, (e: Ev) => void>)[WATCH_KEY](e);
		return body(e);
	});
	return { out, reads: reads_of_request(request)! };
}
