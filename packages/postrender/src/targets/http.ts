/**
 * What a target's API call answers, as one error the purge and publish outboxes read: the status
 * says whether a retry may help (§12.4, §9.6).
 *
 * @packageDocumentation
 */
import { net } from '@ogygia/machine';

export class TargetError extends Error {
	readonly status: number;
	readonly body: string;
	constructor(what: string, status: number, body: string) {
		super(`${what} failed: ${status} ${body.slice(0, 500)}`);
		this.name = 'TargetError';
		this.status = status;
		this.body = body;
	}
}

/** Sends a request; a non-2xx answer throws a `TargetError` naming `what`. */
export async function call(what: string, url: string | URL, init: RequestInit): Promise<Response> {
	const res = await net.fetch(url, init);
	if (!res.ok) {
		const body = await res
			.text()
			.catch((e: unknown) => `(the body could not be read: ${String(e)})`);
		throw new TargetError(what, res.status, body);
	}
	return res;
}

/** Splits `items` into batches of at most `size`. */
export function batches<T>(items: readonly T[], size: number): T[][] {
	const out: T[][] = [];
	for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
	return out;
}
