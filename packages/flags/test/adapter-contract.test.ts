// An adapter that posts through its own `fetch` (handed to it, never the global one): the contract's
// `track` test makes it again with a `fetch` that answers from `sink` (`withFetch`).
import { defineAdapter } from '../src/index.ts';
import { adapterContract } from '../src/testing.ts';

type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

const posting = (fetch: Fetch) =>
	defineAdapter({
		name: 'posting',
		track: {
			async send(events, io) {
				const res = await fetch('https://events.example.com/v1', {
					method: 'POST',
					signal: io.signal,
					headers: { 'idempotency-key': io.idempotencyKey },
					body: JSON.stringify({ events })
				});
				if (!res.ok) throw new Error(`events answered ${res.status}`);
			}
		}
	});

/** The fetch the app's adapter is made with: never the one the contract's sink answers. */
const app_fetch: Fetch = async () => new Response(null, { status: 503 });

adapterContract(posting(app_fetch), {
	sink: (req) => new Response(null, { status: req.headers.has('idempotency-key') ? 202 : 400 }),
	withFetch: posting
});
