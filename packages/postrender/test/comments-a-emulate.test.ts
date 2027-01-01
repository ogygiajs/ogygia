import { expect, it } from 'vitest';
import { TEST_EDGE_CERT } from '../src/testing/cert.ts';
import { start_emulator, type FetchOrigin } from '../src/testing/emulate.ts';

const origin: FetchOrigin = async () => new Response('origin');

it("a Worker bundle under the emulator sees the Workers globals and none of Node's", async () => {
	const emu = await start_emulator({
		profile: 'cloudflare',
		edge: `export default { async fetch() { return new Response([typeof process, typeof require, typeof Buffer, typeof caches, typeof crypto.subtle].join(',')); } };`,
		origin,
		cert: TEST_EDGE_CERT
	});
	try {
		const res = await emu.fetch('/');
		expect(await res.text()).toBe('undefined,undefined,undefined,object,object');
	} finally {
		await emu.close();
	}
});

it("the CDN's API answers this process's fetch before the emulator has started listening", async () => {
	const starting = start_emulator({
		profile: 'cloudflare',
		edge: { fetch: async () => new Response('edge') },
		origin,
		cert: TEST_EDGE_CERT
	});
	const answered = fetch(
		'https://api.cloudflare.com/client/v4/zones/z/origin_tls_client_auth/settings',
		{
			headers: { authorization: 'Bearer t' }
		}
	);
	const emu = await starting;
	try {
		expect(await (await answered).json()).toMatchObject({
			success: true,
			result: { enabled: true }
		});
	} finally {
		await emu.close();
	}
});
