// A STREAM THAT DID NOT CLOSE WHOLE IS A CUT RENDER (flags spec §12.10, postrender §17.5): core
// names it in `facts.cut` through `cut_render`, `stream_left` when the visitor left and
// `stream_card` when an error card went out, so `facts.cut === null` means "closed whole" for every
// answer, streamed or not.
import { describe, expect, it } from 'vitest';
import { scope } from '@ogygia/machine';
import { facts_of } from '../src/plugin/facts.ts';
import { own_response } from '../src/plugin/request-scope.ts';
import { stream_note } from '../src/internal-server.ts';
import { stream_page_deferred } from '../src/server/page-stream.ts';

/** A streamed body of two chunks, the second held until `go`. */
function held_body() {
	let go!: () => void;
	const gate = new Promise<void>((r) => (go = r));
	const body = new ReadableStream<Uint8Array>({
		async start(c) {
			c.enqueue(new TextEncoder().encode('<p>shell</p>'));
			await gate;
			c.enqueue(new TextEncoder().encode('<p>late</p>'));
			c.close();
		}
	});
	return { body, go };
}

describe('a streamed answer that did not close whole', () => {
	it('a stream the visitor left is cut as stream_left', async () => {
		const request = new Request('https://app.test/p');
		const facts = facts_of(request);
		stream_note(request);
		const { body } = held_body();
		const res = own_response(scope(), new Response(body), request);
		const reader = res.body!.getReader();
		await reader.read();
		await reader.cancel();
		expect(facts.ended).toBe('cancelled');
		expect(facts.cut).toBe('stream_left');
	});

	it('a stream an error card went out in is cut as stream_card', () => {
		const request = new Request('https://app.test/p');
		stream_note(request, 'stream_card');
		expect(facts_of(request).streamed).toBe(true);
		expect(facts_of(request).cut).toBe('stream_card');
	});

	it('a stream that closed whole is no cut', async () => {
		const request = new Request('https://app.test/p');
		stream_note(request);
		const { body, go } = held_body();
		const res = own_response(scope(), new Response(body), request);
		go();
		expect(await res.text()).toBe('<p>shell</p><p>late</p>');
		expect(facts_of(request).ended).toBe('body');
		expect(facts_of(request).cut).toBeNull();
	});

	it('an answer that did not stream is not cut by a visitor who leaves after its render', async () => {
		const request = new Request('https://app.test/p');
		const { body } = held_body();
		const res = own_response(scope(), new Response(body), request);
		const reader = res.body!.getReader();
		await reader.read();
		await reader.cancel();
		expect(facts_of(request).ended).toBe('cancelled');
		expect(facts_of(request).cut).toBeNull();
	});

	it('a streamed page whose promise failed is cut as stream_card', async () => {
		const facts = facts_of(new Request('https://app.test/p'));
		const document = new Response('<html><body><p>page</p></body></html>', {
			headers: { 'content-type': 'text/html' }
		});
		const res = stream_page_deferred(
			scope(),
			document,
			[{ id: 0, promise: Promise.reject(new Error('the data is down')) }],
			1,
			undefined,
			'/p',
			facts
		);
		await res.text();
		expect(facts.cut).toBe('stream_card');
	});
});
