// The edge proof (§10.1): only a connection whose client certificate is pinned proves an edge.
import { describe, expect, it } from 'vitest';
import { mtls } from '../src/mtls.ts';

const PIN = 'ab'.repeat(32);
const colons = PIN.toUpperCase().match(/../g)!.join(':');
const req = (headers: Record<string, string> = {}) => new Request('https://o.test/', { headers });
const socket = (o: { encrypted?: boolean; authorized?: boolean; fp?: string }) => ({
	req: {
		socket: {
			encrypted: o.encrypted ?? true,
			authorized: o.authorized ?? true,
			getPeerCertificate: () => (o.fp === undefined ? {} : { fingerprint256: o.fp })
		}
	}
});

describe('mtls', () => {
	it('a pinned, verified client certificate on the socket proves the edge', () => {
		const p = mtls({ pins: [PIN], via: 'socket' });
		expect(p.prove(req(), socket({ fp: colons }))).toEqual({ ok: true, pin: PIN });
	});

	it('says why a socket proves nothing', () => {
		const p = mtls({ pins: [PIN], via: 'socket' });
		expect(p.prove(req(), undefined)).toEqual({ ok: false, why: 'no_tls' });
		expect(p.prove(req(), socket({ encrypted: false, fp: colons }))).toEqual({
			ok: false,
			why: 'no_tls'
		});
		expect(p.prove(req(), socket({}))).toEqual({ ok: false, why: 'no_cert' });
		expect(p.prove(req(), socket({ authorized: false, fp: colons }))).toEqual({
			ok: false,
			why: 'unverified'
		});
		expect(p.prove(req(), socket({ fp: 'cd'.repeat(32) }))).toEqual({ ok: false, why: 'unpinned' });
	});

	it('a verifying proxy’s header proves the edge, as hex or as an XFCC hash', () => {
		const hex = mtls({ pins: [PIN], via: { header: 'x-cert', format: 'sha256-hex' } });
		expect(hex.prove(req({ 'x-cert': PIN }), undefined).ok).toBe(true);
		expect(hex.prove(req(), undefined)).toEqual({ ok: false, why: 'no_proxy_header' });
		const xfcc = mtls({ pins: [PIN], via: { header: 'x-forwarded-client-cert', format: 'xfcc' } });
		expect(
			xfcc.prove(
				req({ 'x-forwarded-client-cert': `By=spiffe://x;Hash=${PIN};Subject="CN=edge"` }),
				undefined
			).ok
		).toBe(true);
	});

	it('a socket that throws proves nothing, and prove never throws', () => {
		const p = mtls({ pins: [PIN], via: 'socket' });
		const bad = {
			req: {
				socket: {
					encrypted: true,
					getPeerCertificate: () => {
						throw new Error('x');
					}
				}
			}
		};
		expect(p.prove(req(), bad)).toEqual({ ok: false, why: 'unverified' });
	});
});
