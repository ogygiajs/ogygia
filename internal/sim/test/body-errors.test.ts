// A body the network broke off fails its read as a browser's does (src/happy.ts
// `network_body_errors`): with the page's own `TypeError`, the Fetch standard's word for a network
// error, never happy-dom's `DOMException` (`EncodingError`), which no browser says (#3288).
import { describe, expect, it } from 'vitest';
import { Browser } from 'happy-dom';
import { network_body_errors } from '../src/happy.ts';

describe('a response body', () => {
	it('the network broke off fails its read with the page’s TypeError, as a browser’s does', async () => {
		network_body_errors();
		const browser = new Browser({
			settings: { suppressInsecureJavaScriptEnvironmentWarning: true }
		});
		try {
			const page = browser.newPage();
			page.url = 'https://example.com/';
			const w = page.mainFrame.window as unknown as {
				Response: typeof Response;
				TypeError: typeof TypeError;
				DOMException: typeof DOMException;
			};
			const body = new ReadableStream<Uint8Array>({
				start(c) {
					c.enqueue(new TextEncoder().encode('<p>half'));
					c.error(new TypeError('network error: offline'));
				}
			});
			const res = new w.Response(body as never);
			const error = await res.text().then(
				() => null,
				(e: unknown) => e
			);
			expect(error).toBeInstanceOf(w.TypeError);
			expect(error).not.toBeInstanceOf(w.DOMException);
			expect((error as Error).message).toContain('network error');
		} finally {
			await browser.close();
		}
	});

	it('that came whole still reads whole', async () => {
		network_body_errors();
		const browser = new Browser({
			settings: { suppressInsecureJavaScriptEnvironmentWarning: true }
		});
		try {
			const page = browser.newPage();
			const w = page.mainFrame.window as unknown as {
				Response: typeof Response;
			};
			const res = new w.Response('whole');
			await expect(res.text()).resolves.toBe('whole');
		} finally {
			await browser.close();
		}
	});
});
