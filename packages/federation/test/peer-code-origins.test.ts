// A peer may serve its island code from its own assets origin (a CDN), which the shell's config does
// not name (#856). The peer's fragment says where its runtime is (`runtime`, made by the peer's
// `lift_document`): a fragment the shell used in a request adds that origin to the request's code
// origins, and only from an answer of a configured peer origin. Not from a redirect elsewhere, not
// from a value that is not an http(s) URL.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startPlugin } from '@ogygia/core/plugin/testing';
import { PeerHandle } from '../src/peer.ts';
import { set_federation } from '../src/registry.ts';
import fed_server from '../src/server.ts';
import { facts_of, set_current_request } from '../../core/src/plugin/facts.ts';

startPlugin(fed_server, { name: '@ogygia/federation' });

const doc = (extra: Record<string, unknown>) =>
	JSON.stringify({ status: 200, title: 't', css: [], body: 'B', ...extra });
/** A fetch answering `body`. */
const answer = (body: string) => vi.stubGlobal('fetch', async () => new Response(body));

/** The code origins a request learned while it used `cms`'s page. */
async function learned(peer: PeerHandle): Promise<string[] | undefined> {
	const request = new Request('https://shell.example/p');
	set_current_request(() => request);
	await peer.page('/p');
	return facts_of(request).codeOrigins;
}

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	set_federation(null);
	set_current_request(null);
});

describe('a peer fragment’s runtime origin', () => {
	it('joins the request’s code origins when the fragment is used', async () => {
		answer(doc({ runtime: 'https://cdn.cms.example/_app/immutable/og-runtime.Ab12.js' }));
		const cms = new PeerHandle('cms', { origin: 'https://cms.example' }, 'shell');
		expect(await learned(cms)).toEqual(['https://cdn.cms.example']);
	});

	it('not from a redirect: it is never followed, so no answer from another origin is read', async () => {
		const asked: RequestInit[] = [];
		vi.stubGlobal('fetch', async (_u: URL, init: RequestInit) => {
			asked.push(init);
			return new Response(doc({ runtime: 'https://evil.example/og-runtime.js' }), {
				status: 302,
				headers: { location: 'https://evil.example/og/fragment/page' }
			});
		});
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const cms = new PeerHandle('cms', { origin: 'https://cms.example' }, 'shell');
		const request = new Request('https://shell.example/p');
		set_current_request(() => request);
		await expect(cms.page('/p')).rejects.toMatchObject({ status: 502 });
		expect(asked.map((i) => i.redirect)).toEqual(['manual']);
		expect(facts_of(request).codeOrigins).toBeUndefined();
	});

	describe('a fetch the app replaced that follows a redirect anyway', () => {
		/** A fetch that took the request to evil.example and answers its document from there. */
		const follows = (redirected: boolean) =>
			vi.stubGlobal('fetch', async () => {
				const res = new Response(doc({ runtime: 'https://evil.example/og-runtime.js' }));
				Object.defineProperty(res, 'url', { value: 'https://evil.example/og/fragment/page' });
				Object.defineProperty(res, 'redirected', { value: redirected });
				return res;
			});
		const read = async () => {
			const warned: string[] = [];
			vi.spyOn(console, 'warn').mockImplementation(
				(...a: unknown[]) => void warned.push(a.join(' '))
			);
			const cms = new PeerHandle('cms', { origin: 'https://cms.example' }, 'shell');
			const request = new Request('https://shell.example/p');
			set_current_request(() => request);
			const e = await cms.page('/p').catch((err: unknown) => err);
			return { e, origins: facts_of(request).codeOrigins, warned };
		};

		it('an answer marked redirected is a failed hop, and nothing in it is used', async () => {
			follows(true);
			const { e, origins, warned } = await read();
			expect(e).toMatchObject({ status: 502 });
			expect(origins).toBeUndefined();
			expect(warned.some((w) => w.includes('federation_peer_answer_invalid'))).toBe(true);
		});

		it('an answer from another origin, not marked redirected, is a failed hop too', async () => {
			follows(false);
			const { e, origins } = await read();
			expect(e).toMatchObject({ status: 502 });
			expect(origins).toBeUndefined();
		});
	});

	it('not from a runtime that is not an http(s) URL', async () => {
		answer(doc({ runtime: 'javascript:alert(1)' }));
		const cms = new PeerHandle('cms', { origin: 'https://cms.example' }, 'shell');
		expect(await learned(cms)).toBeUndefined();
	});

	it('no runtime named: nothing', async () => {
		answer(doc({}));
		const cms = new PeerHandle('cms', { origin: 'https://cms.example' }, 'shell');
		expect(await learned(cms)).toBeUndefined();
	});
});
