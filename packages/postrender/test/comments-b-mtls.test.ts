import { describe, expect, it } from 'vitest';
import { mtls } from '../src/mtls.ts';

const PIN = 'ab'.repeat(32);
const OTHER = 'cd'.repeat(32);
const req = (headers: Record<string, string>) => new Request('https://o.test/', { headers });

describe('mtls via an XFCC header', () => {
	it('an XFCC header proves the edge by its first element only', () => {
		const p = mtls({ pins: [PIN], via: { header: 'x-forwarded-client-cert', format: 'xfcc' } });
		const first_pinned = `Hash=${PIN};Subject="CN=edge",Hash=${OTHER}`;
		const later_pinned = `Hash=${OTHER};Subject="CN=x",Hash=${PIN}`;
		expect(p.prove(req({ 'x-forwarded-client-cert': first_pinned }), undefined).ok).toBe(true);
		expect(p.prove(req({ 'x-forwarded-client-cert': later_pinned }), undefined).ok).toBe(false);
	});

	it('an XFCC header with no hash in its first element proves nothing', () => {
		const p = mtls({ pins: [PIN], via: { header: 'x-forwarded-client-cert', format: 'xfcc' } });
		expect(p.prove(req({ 'x-forwarded-client-cert': 'Subject="CN=edge"' }), undefined)).toEqual({
			ok: false,
			why: 'no_cert'
		});
	});
});
