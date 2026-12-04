// The replay memory is bounded, so a full one must refuse new calls and forget no live one: a
// captured call presented again inside its window is refused however many calls came between
// (#2312). A call with only the older headers took two places in the old memory, a token call one.
import { createHash, generateKeyPairSync, sign as ed_sign } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { startPlugin } from '@ogygia/core/plugin/testing';
import fed_server from '../src/server.ts';
import { sign_headers, verify_signed_request } from '../src/wire.ts';

startPlugin(fed_server, { name: '@ogygia/federation' });

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const pub = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
const priv = privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64');
const at_cms = { publicKeys: [pub], audience: 'cms.test' };
const SKEW = 120_000;
/** As many calls as the replay memory holds at once. */
const FULL = 100_000;

/** One signed call: its headers, with the capability (`x-og-cap`) or only the older headers. */
const call = (i: number, older: boolean): { url: URL; headers: Record<string, string> } => {
	const url = new URL(`http://cms.test/og/fragment/page?path=/p${i}`);
	const headers = sign_headers(priv, 'GET', url, undefined, { sub: 'u1' }, 'cms.test');
	if (older) delete headers['x-og-cap'];
	return { url, headers };
};
const send = (c: { url: URL; headers: Record<string, string> }) =>
	verify_signed_request(at_cms, new Request(c.url, { headers: c.headers }), c.url);

beforeAll(() => {
	vi.useFakeTimers({
		toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval']
	});
	vi.setSystemTime(1_800_000_000_000);
});
afterAll(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

/** A call with only the older headers, signed here with the nonce given (as a peer could). */
const older_with = (nonce: string): { url: URL; headers: Record<string, string> } => {
	const url = new URL('http://cms.test/og/fragment/page?path=/n');
	const ts = String(Date.now());
	const bhash = createHash('sha256').update(new Uint8Array(0)).digest('base64');
	const payload = `${ts}.GET.${url.pathname}${url.search}.${bhash}..cms.test.${nonce}`;
	const sig = ed_sign(null, Buffer.from(payload), privateKey).toString('base64');
	return { url, headers: { 'x-og-ts': ts, 'x-og-n': nonce, 'x-og-sig': sig } };
};

describe('an older-header nonce is up to 128 URL-safe characters, or none', () => {
	it('a nonce of any length from 1 to 128 URL-safe characters, or none, is accepted once (a hand-made signer picks its own)', () => {
		for (const nonce of [
			'',
			'short',
			'abcdefghij_klmnop',
			'abcdefghij_klmnopq-rst',
			'abcdefghij_klmnopq-rstuvwxyz0123456789AB',
			'x'.repeat(128)
		]) {
			const c = older_with(nonce);
			expect(send(c)).toEqual({});
			expect(send(c)).toBeNull();
		}
	});

	it('a signed 16 KB nonce is refused, and so is one past 128 characters or not URL-safe', () => {
		for (const nonce of [
			'n'.repeat(16 * 1024),
			'y'.repeat(129),
			'abc.defghij_klmnopq-rs',
			'abcdefghij+klmnopq/rst'
		])
			expect(send(older_with(nonce))).toBeNull();
	});
});

it('an older-header call presented twice at the last moment of its window is accepted once', () => {
	const c = call(-2, true);
	vi.advanceTimersByTime(SKEW);
	expect(send(c)?.user?.sub).toBe('u1');
	expect(send(c)).toBeNull();
	vi.advanceTimersByTime(SKEW + 1);
});

describe('a full replay memory refuses new calls, never forgets a live one (#2312)', () => {
	for (const older of [true, false])
		it(`a captured ${older ? 'older-header' : 'token'} call is refused after ${FULL} others inside its window`, () => {
			const warned: string[] = [];
			const spy = vi
				.spyOn(console, 'warn')
				.mockImplementation((...a: unknown[]) => void warned.push(a.join(' ')));
			const a = call(-1, older);
			expect(send(a)?.user?.sub).toBe('u1');
			let accepted = 0;
			for (let i = 0; i < FULL; i++) if (send(call(i, older))) accepted++;
			expect(accepted).toBe(FULL - 1);
			expect(send(a)).toBeNull();
			expect(warned.filter((w) => w.includes('federation_replay_full'))).toHaveLength(1);
			// once the window has passed, the memory has room again
			vi.advanceTimersByTime(SKEW + 1);
			expect(send(call(FULL, older))?.user?.sub).toBe('u1');
			vi.advanceTimersByTime(SKEW + 1);
			spy.mockRestore();
		}, 300_000);

	it('under steady overload a full memory is said once, while some calls expire and new ones take their places', () => {
		const warned: string[] = [];
		const spy = vi
			.spyOn(console, 'warn')
			.mockImplementation((...a: unknown[]) => void warned.push(a.join(' ')));
		const early = FULL / 20;
		const a = call(-1, false);
		expect(send(a)?.user?.sub).toBe('u1');
		for (let i = 1; i < early; i++) send(call(i, false));
		vi.advanceTimersByTime(1_000);
		for (let i = early; i < FULL + 5; i++) send(call(i, false));
		expect(send(a)).toBeNull();
		expect(send(call(FULL + 5, false))).toBeNull();
		vi.advanceTimersByTime(SKEW + 2 - 1_000);
		let accepted = 0;
		for (let i = 0; i < early + 5; i++) if (send(call(FULL + 10 + i, false))) accepted++;
		expect(accepted).toBe(early);
		expect(warned.filter((w) => w.includes('federation_replay_full'))).toHaveLength(1);
		vi.advanceTimersByTime(2 * SKEW + 2);
		spy.mockRestore();
	}, 300_000);
});
