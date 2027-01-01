// THE REQUEST'S OWNER on a real Node server (#3069). `own_response` closes the response cleanly
// when the owner ends before the body is read, since an owner ended by `request.signal` means
// nobody is left to read it. That holds only while the platform aborts the signal after the
// connection is already gone. These tests pin it for SvelteKit's Node bridge (`getRequest` and
// `setResponse` from `@sveltejs/kit/node`, which adapter-node, vite dev and vite preview use):
// - the request body being read does not abort the signal, so a POST's page streams to its end;
// - when the signal aborts (the visitor half-closes, or the app cancels the request body), the
//   socket is already closed, so a cut-short page never gets the chunked encoding's last chunk and
//   no cache in front of the app can take it as whole.
// If Kit or Node starts aborting the signal while the socket can still write, these fail, and
// `own_response` must error the cut-short body instead of closing it.
import http from 'node:http';
import net from 'node:net';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { getRequest, setResponse } from '@sveltejs/kit/node';
import { own_response, request_scope } from '../src/plugin/request-scope.ts';

const FIRST = '<p>first</p>';
const LAST = '<p>last</p>';
const CHUNKED_END = '0\r\n\r\n';

type Served = {
	/** the handler has its request, and its owner */
	request: Promise<Request>;
	/** the owner ended */
	ended: Promise<void>;
	/** lets the page's last chunk go */
	release: () => void;
};

let server: http.Server | null = null;
afterEach(async () => {
	const s = server;
	server = null;
	if (s) await new Promise<void>((done) => s.close(() => done()));
});

/** A server that answers one request with a page streamed in two chunks: the second waits for
 *  `release`. `read_body` runs on the request first. */
async function serve(
	read_body: (request: Request) => Promise<void>
): Promise<Served & { port: number }> {
	let got!: (request: Request) => void;
	let ended!: () => void;
	let released!: () => void;
	const served = {
		request: new Promise<Request>((r) => (got = r)),
		ended: new Promise<void>((r) => (ended = r)),
		release: () => released()
	};
	const gate = new Promise<void>((r) => (released = r));
	const s = http.createServer(async (req, res) => {
		const request = await getRequest({ request: req, base: 'http://app.test' });
		const owner = request_scope(request);
		owner.defer(ended);
		got(request);
		await read_body(request);
		let pulls = 0;
		const page = new ReadableStream<Uint8Array>({
			async pull(controller) {
				if (pulls++ === 0) return controller.enqueue(new TextEncoder().encode(FIRST));
				await gate;
				controller.enqueue(new TextEncoder().encode(LAST));
				controller.close();
			}
		});
		const response = new Response(page, { headers: { 'content-type': 'text/html' } });
		await setResponse(res, own_response(owner, response, request));
	});
	server = s;
	await new Promise<void>((done) => s.listen(0, '127.0.0.1', done));
	return { ...served, port: (s.address() as AddressInfo).port };
}

/** A raw client: sends `head` (and `then`, once the page's first chunk is in), and gives every byte
 *  it got once the connection closes. */
function visit(port: number, head: string, then?: (socket: net.Socket) => void) {
	const socket = net.connect(port, '127.0.0.1');
	let raw = '';
	let first!: () => void;
	const first_chunk = new Promise<void>((r) => (first = r));
	socket.on('data', (d) => {
		raw += d.toString('latin1');
		if (raw.includes(FIRST)) first();
	});
	const closed = new Promise<string>((done) => socket.on('close', () => done(raw)));
	socket.on('error', () => {});
	socket.write(head);
	void first_chunk.then(() => then?.(socket));
	return { socket, first_chunk, closed };
}

/** A raw HTTP/1.1 request: its head lines, then the body bytes sent (maybe fewer than it says). */
const http1 = (head: string[], body = '') => `${head.join('\r\n')}\r\n\r\n${body}`;

const ticks = () => new Promise((r) => setTimeout(r, 50));

describe('the request owner on the Node adapter', () => {
	it('a POST whose body the page read streams to its last chunk, its owner open until then', async () => {
		const app = await serve(async (request) => {
			await request.text();
		});
		const client = visit(
			app.port,
			http1(
				[
					'POST / HTTP/1.1',
					'Host: app.test',
					'Connection: close',
					'Content-Type: text/plain',
					'Content-Length: 5'
				],
				'hello'
			)
		);
		const request = await app.request;
		await client.first_chunk;
		await ticks();
		expect(request.signal.aborted).toBe(false);
		let ended = false;
		void app.ended.then(() => (ended = true));
		await ticks();
		expect(ended).toBe(false);
		app.release();
		const raw = await client.closed;
		expect(raw).toContain(LAST);
		expect(raw.endsWith(CHUNKED_END)).toBe(true);
		await app.ended;
	});

	it('a visitor who half-closes mid-page ends the owner, and the page never ends cleanly on the wire', async () => {
		const app = await serve(async () => {});
		const client = visit(app.port, http1(['GET / HTTP/1.1', 'Host: app.test']), (s) => s.end());
		const request = await app.request;
		await app.ended;
		expect(request.signal.aborted).toBe(true);
		app.release();
		const raw = await client.closed;
		expect(raw).toContain(FIRST);
		expect(raw).not.toContain(LAST);
		expect(raw.endsWith(CHUNKED_END)).toBe(false);
	});

	it('an app that cancels the request body mid-read drops the connection, so no page ends cleanly', async () => {
		const app = await serve(async (request) => {
			const reader = request.body!.getReader();
			await reader.read();
			await reader.cancel();
		});
		const client = visit(
			app.port,
			http1(
				['POST / HTTP/1.1', 'Host: app.test', 'Content-Type: text/plain', 'Content-Length: 10'],
				'12345'
			)
		);
		const request = await app.request;
		app.release();
		const raw = await client.closed;
		expect(request.signal.aborted).toBe(true);
		expect(raw).not.toContain(LAST);
		expect(raw.endsWith(CHUNKED_END)).toBe(false);
		await app.ended;
	});
});
