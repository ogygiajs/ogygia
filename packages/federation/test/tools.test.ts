import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dedent } from '@ogygia/core/plugin/utils';
import { mintKeys, probePeer, widgetStubs } from '../src/tools.ts';

describe('mintKeys', () => {
	it('mints an ML-DSA-65 pair whose public key verifies what the signing key signs', () => {
		const keys = mintKeys('shell');
		const priv = createPrivateKey({
			key: Buffer.from(keys.signingKey, 'base64'),
			format: 'der',
			type: 'pkcs8'
		});
		const pub = createPublicKey({
			key: Buffer.from(keys.publicKey, 'base64'),
			format: 'der',
			type: 'spki'
		});
		expect(priv.asymmetricKeyType).toBe('ml-dsa-65');
		const data = Buffer.from('a fragment request');
		expect(verify(null, data, pub, sign(null, data, priv))).toBe(true);
	});

	it('names the env lines from the name, upper-cased, and OGYGIA without one', () => {
		const keys = mintKeys('my-shell.app');
		expect(keys.name).toBe('MY_SHELL_APP');
		expect(keys.env).toBe(
			`${dedent`
				export MY_SHELL_APP_SIGNING_KEY=${keys.signingKey}
				export MY_SHELL_APP_PUBLIC_KEY=${keys.publicKey}
			`}\n`
		);
		expect(mintKeys().name).toBe('OGYGIA');
		expect(mintKeys('--').name).toBe('OGYGIA');
	});

	it('a name that starts with a digit still makes a valid shell env name', () => {
		const keys = mintKeys('1shell');
		expect(keys.name).toMatch(/^[A-Z_][A-Z0-9_]*$/);
		expect(keys.name).toBe('OGYGIA_1SHELL');
		expect(keys.env.startsWith('export OGYGIA_1SHELL_SIGNING_KEY=')).toBe(true);
	});

	it('each call mints a new pair', () => {
		expect(mintKeys('a').signingKey).not.toBe(mintKeys('a').signingKey);
	});
});

let server: Server | null = null;
afterEach(async () => {
	vi.unstubAllGlobals();
	const s = server;
	server = null;
	if (s) await new Promise((r) => s.close(r));
});

async function peer_at(
	handler: (req: IncomingMessage, res: ServerResponse, url: URL) => void
): Promise<string> {
	server = createServer((req, res) => handler(req, res, new URL(req.url ?? '/', 'http://x')));
	await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
	return `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
}

function answering(page: number, catalog: { status: number; body: string }) {
	return (_req: IncomingMessage, res: ServerResponse, url: URL) => {
		if (url.pathname.endsWith('/__catalog')) {
			res.writeHead(catalog.status, { 'content-type': 'application/json' });
			res.end(catalog.body);
		} else {
			res.writeHead(page);
			res.end();
		}
	};
}

describe('probePeer', () => {
	it('a signed peer with a catalog: its page endpoint asks for a signature, and its widgets are listed', async () => {
		const asked: string[] = [];
		const origin = await peer_at((req, res, url) => {
			asked.push(`${req.method} ${url.pathname}${url.search}`);
			answering(401, {
				status: 200,
				body: JSON.stringify({ names: ['card'], widgets: { card: { props: ['title'] } } })
			})(req, res, url);
		});
		const probe = await probePeer(`${origin}/some/page?x=1`);
		expect(probe).toEqual({
			origin,
			pages: 'signed',
			catalog: { names: ['card'], widgets: { card: { props: ['title'] } } }
		});
		expect(asked.sort()).toEqual(['GET /og/fragment/__catalog', 'GET /og/fragment/page?path=%2F']);
	});

	it('an open, an absent and an odd page endpoint each read as such', async () => {
		const none = { status: 404, body: '' };
		expect((await probePeer(await peer_at(answering(200, none)))).pages).toBe('open');
		await new Promise((r) => server!.close(r));
		expect((await probePeer(await peer_at(answering(404, none)))).pages).toBe('absent');
		await new Promise((r) => server!.close(r));
		expect((await probePeer(await peer_at(answering(418, none)))).pages).toBe(418);
	});

	it('a catalog that is not JSON, or not a list of names, is no catalog', async () => {
		const origin = await peer_at(answering(401, { status: 200, body: '<html>hi</html>' }));
		expect((await probePeer(origin)).catalog).toBeNull();
		await new Promise((r) => server!.close(r));
		const odd = await peer_at(answering(401, { status: 200, body: '{"names":[1]}' }));
		expect((await probePeer(odd)).catalog).toBeNull();
	});

	it('a peer that does not answer in time is unreachable, and its requests are let go', async () => {
		let closed = 0;
		const origin = await peer_at((req) => {
			req.on('close', () => closed++);
		});
		const probe = await probePeer(origin, { timeout: 50 });
		expect(probe).toEqual({ origin, pages: 'unreachable', catalog: null });
		await expect.poll(() => closed).toBe(2);
	});

	it('a probe whose GET fails with an error of its own ends the other GET it started (#2873)', async () => {
		const signals: AbortSignal[] = [];
		vi.stubGlobal('fetch', async (u: string, init: RequestInit) => {
			signals.push(init.signal!);
			if (u.endsWith('/__catalog')) return new Response(new ReadableStream());
			await Promise.resolve();
			throw new RangeError('a replaced fetch broke');
		});
		await expect(probePeer('http://peer.test')).rejects.toThrow('a replaced fetch broke');
		expect(signals.map((s) => s.aborted)).toEqual([true, true]);
	});

	it('an origin nothing listens on is unreachable', async () => {
		const origin = await peer_at(() => {});
		await new Promise((r) => server!.close(r));
		server = null;
		expect((await probePeer(origin)).pages).toBe('unreachable');
	});

	it("the caller's abort rejects with the caller's reason", async () => {
		const origin = await peer_at(() => {});
		const ac = new AbortController();
		const probe = probePeer(origin, { signal: ac.signal });
		setTimeout(() => ac.abort(new Error('stopped')), 20);
		await expect(probe).rejects.toThrow('stopped');
	});

	it('a signal already aborted rejects before any request', async () => {
		const fetch = vi.fn();
		vi.stubGlobal('fetch', fetch);
		const ac = new AbortController();
		ac.abort(new Error('never started'));
		await expect(probePeer('https://peer.example.com', { signal: ac.signal })).rejects.toThrow(
			'never started'
		);
		expect(fetch).not.toHaveBeenCalled();
	});

	it('a signal already aborted leaves no timer behind', async () => {
		vi.useFakeTimers();
		try {
			const ac = new AbortController();
			ac.abort(new Error('never started'));
			await expect(probePeer('https://peer.example.com', { signal: ac.signal })).rejects.toThrow(
				'never started'
			);
			expect(vi.getTimerCount()).toBe(0);
		} finally {
			vi.useRealTimers();
		}
	});

	it('a timeout that is not a finite number is refused before any request', async () => {
		const fetch = vi.fn();
		vi.stubGlobal('fetch', fetch);
		await expect(
			probePeer('https://peer.example.com', { timeout: Number.NaN })
		).rejects.toMatchObject({ code: 'federation_tools_bad_option' });
		expect(fetch).not.toHaveBeenCalled();
	});

	it('a timeout past what a timer holds waits for the peer instead of ending at once', async () => {
		const origin = await peer_at((req, res, url) => {
			setTimeout(() => answering(401, { status: 404, body: '' })(req, res, url), 30);
		});
		expect((await probePeer(origin, { timeout: 2 ** 40 })).pages).toBe('signed');
	});

	it('a catalog whose widget props are not a list of names is no catalog', async () => {
		const origin = await peer_at(
			answering(401, {
				status: 200,
				body: JSON.stringify({ names: ['card'], widgets: { card: { props: 'title' } } })
			})
		);
		expect((await probePeer(origin)).catalog).toBeNull();
	});

	it('a request that fails for a reason other than the network rejects with it', async () => {
		vi.stubGlobal('fetch', () => Promise.reject(new RangeError('bad header')));
		await expect(probePeer('https://peer.example.com')).rejects.toThrow('bad header');
	});

	it('a catalog body cut off partway is no catalog, and the page endpoint still reads (#2872)', async () => {
		const origin = await peer_at((_req, res, url) => {
			if (url.pathname.endsWith('/__catalog')) {
				res.writeHead(200, { 'content-type': 'application/json', 'content-length': '1000' });
				res.write('{"names":["ca');
				setTimeout(() => res.destroy(), 20);
			} else {
				res.writeHead(401);
				res.end();
			}
		});
		const probe = await probePeer(origin);
		expect(probe).toEqual({ origin, pages: 'signed', catalog: null });
	});

	it('a catalog body that fails to read for a reason other than its JSON rejects with it', async () => {
		vi.stubGlobal('fetch', async (url: string) =>
			url.endsWith('__catalog')
				? ({
						ok: true,
						status: 200,
						text: () => Promise.reject(new RangeError('body broke'))
					} as never)
				: new Response(null, { status: 401 })
		);
		await expect(probePeer('https://peer.example.com')).rejects.toThrow('body broke');
	});

	it("the caller's abort while the catalog is read rejects with the caller's reason", async () => {
		const ac = new AbortController();
		vi.stubGlobal('fetch', async (url: string) =>
			url.endsWith('__catalog')
				? ({
						ok: true,
						status: 200,
						text: () => {
							ac.abort(new Error('stopped mid-read'));
							return Promise.reject(new TypeError('aborted'));
						}
					} as never)
				: new Response(null, { status: 401 })
		);
		await expect(probePeer('https://peer.example.com', { signal: ac.signal })).rejects.toThrow(
			'stopped mid-read'
		);
	});

	it('a peer that redirects is never followed: its page endpoint reads as the redirect, and it has no catalog', async () => {
		const elsewhere_asked: string[] = [];
		const elsewhere = createServer((req, res) => {
			elsewhere_asked.push(req.url ?? '');
			res.writeHead(200, { 'content-type': 'application/json' });
			res.end(JSON.stringify({ names: ['card'], widgets: {} }));
		});
		await new Promise<void>((r) => elsewhere.listen(0, '127.0.0.1', r));
		try {
			const to = `http://localhost:${(elsewhere.address() as AddressInfo).port}`;
			const origin = await peer_at((req, res) => {
				res.writeHead(302, { location: `${to}${req.url ?? '/'}` });
				res.end();
			});
			const probe = await probePeer(origin);
			expect(elsewhere_asked).toEqual([]);
			expect(probe.pages).toBe(302);
			expect(probe.catalog).toBeNull();
		} finally {
			await new Promise((r) => elsewhere.close(r));
		}
	});

	it('an answer a replaced fetch brought back from another origin is not the peer’s', async () => {
		vi.stubGlobal('fetch', async (url: string) => {
			const res = url.endsWith('/__catalog')
				? Response.json({ names: ['card'], widgets: {} })
				: new Response(null, { status: 200 });
			Object.defineProperty(res, 'url', { value: 'https://evil.example/og/fragment/__catalog' });
			Object.defineProperty(res, 'redirected', { value: true });
			return res;
		});
		const probe = await probePeer('https://peer.example.com');
		expect(probe.pages).toBe('unreachable');
		expect(probe.catalog).toBeNull();
	});
});

describe('widgetStubs', () => {
	it('writes the name union, the list and each widget props shape', () => {
		expect(
			widgetStubs(
				{ names: ['card', 'promo'], widgets: { card: { props: ['title', 'href'] } } },
				'https://cms.example.com'
			)
		).toBe(
			`${dedent`
				// generated by widgetStubs() from @ogygia/federation/tools for https://cms.example.com — do not edit
				export type WidgetName = "card" | "promo";
				export const WIDGET_NAMES = ["card","promo"] as const;
				export interface WidgetProps {
					"card": { "title"?: string; "href"?: string };
					"promo": Record<string, string>;
				}
			`}\n`
		);
	});

	it('the header names the origin only, so an origin string cannot add code to the module', () => {
		const source = widgetStubs(
			{ names: ['card'], widgets: {} },
			'https://cms.example.com/\nexport const injected = 1;//'
		);
		expect(source.split('\n')[0]).toBe(
			'// generated by widgetStubs() from @ogygia/federation/tools for https://cms.example.com — do not edit'
		);
		expect(source).not.toContain('injected');
	});

	it('a catalog whose props are not a list of names is refused with a code, not a TypeError', () => {
		const bad = { names: ['card'], widgets: { card: { props: 'title' } } } as unknown as Parameters<
			typeof widgetStubs
		>[0];
		expect(() => widgetStubs(bad, 'https://cms.example.com')).toThrow(
			expect.objectContaining({ code: 'federation_catalog_invalid' })
		);
	});

	it('an empty catalog has the never union', () => {
		expect(widgetStubs({ names: [], widgets: {} }, 'https://x.example.com')).toContain(
			'export type WidgetName = never;'
		);
	});
});
