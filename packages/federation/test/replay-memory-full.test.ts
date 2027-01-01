// The replay memory is bounded, so a full one must refuse new calls and forget no live one: a
// captured call presented again inside its window is refused however many calls came between
// (#2312).
import { generateKeyPairSync } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { startPlugin } from '@ogygia/core/plugin/testing';
import fed_server from '../src/server.ts';
import { sign_headers, verify_signed_request } from '../src/wire.ts';

startPlugin(fed_server, { name: '@ogygia/federation' });

const { publicKey, privateKey } = generateKeyPairSync('ml-dsa-65');
const pub = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
const priv = privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64');
const at_cms = { publicKeys: [pub], audience: 'cms.test' };
const SKEW = 120_000;
/** As many calls as the replay memory holds at once. */
const FULL = 100_000;

/** One signed call: its headers, carrying the capability (`x-og-cap`). */
const call = (i: number): { url: URL; headers: Record<string, string> } => {
	const url = new URL(`http://cms.test/og/fragment/page?path=/p${i}`);
	const headers = sign_headers(priv, 'GET', url, undefined, { sub: 'u1' }, 'cms.test');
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
afterEach(() => {
	vi.advanceTimersByTime(2 * SKEW + 2);
	vi.restoreAllMocks();
});
afterAll(() => {
	vi.useRealTimers();
});

describe('a full replay memory refuses new calls, never forgets a live one (#2312)', () => {
	it(`a captured call is refused after ${FULL} others inside its window`, () => {
		const warned: string[] = [];
		vi.spyOn(console, 'warn').mockImplementation(
			(...a: unknown[]) => void warned.push(a.join(' '))
		);
		const a = call(-1);
		expect(send(a)?.user?.sub).toBe('u1');
		let accepted = 0;
		for (let i = 0; i < FULL; i++) if (send(call(i))) accepted++;
		expect(accepted).toBe(FULL - 1);
		expect(send(a)).toBeNull();
		expect(warned.filter((w) => w.includes('federation_replay_full'))).toHaveLength(1);
		// once the window has passed, the memory has room again
		vi.advanceTimersByTime(SKEW + 1);
		expect(send(call(FULL))?.user?.sub).toBe('u1');
	}, 300_000);

	it('under steady overload a full memory is said once, while some calls expire and new ones take their places', () => {
		const warned: string[] = [];
		vi.spyOn(console, 'warn').mockImplementation(
			(...a: unknown[]) => void warned.push(a.join(' '))
		);
		const early = FULL / 20;
		const a = call(-1);
		expect(send(a)?.user?.sub).toBe('u1');
		for (let i = 1; i < early; i++) send(call(i));
		vi.advanceTimersByTime(1_000);
		for (let i = early; i < FULL + 5; i++) send(call(i));
		expect(send(a)).toBeNull();
		expect(send(call(FULL + 5))).toBeNull();
		vi.advanceTimersByTime(SKEW + 2 - 1_000);
		let accepted = 0;
		for (let i = 0; i < early + 5; i++) if (send(call(FULL + 10 + i))) accepted++;
		expect(accepted).toBe(early);
		expect(warned.filter((w) => w.includes('federation_replay_full'))).toHaveLength(1);
	}, 300_000);
});
