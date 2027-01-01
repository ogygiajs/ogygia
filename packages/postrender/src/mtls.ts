/**
 * The edge proof (§10.1): origin reads `og-key` and `og-rid` only on a connection whose client
 * certificate is one of the pins. `'socket'`: this process terminates TLS and asked for client
 * certificates (the platform hands it the socket). `{ header }`: a proxy you run verifies the
 * certificate and always overwrites `header` with the leaf's SHA-256 or an `x-forwarded-client-cert`.
 *
 * @packageDocumentation
 */
import type { EdgeProof, EdgeProven } from './types.ts';

/** A pin as compared: lower-case hex, no colons. */
export const pin_of = (s: string): string => s.toLowerCase().replace(/[^0-9a-f]/g, '');

interface PeerSocket {
	readonly encrypted?: boolean;
	readonly authorized?: boolean;
	getPeerCertificate?(): { fingerprint256?: string } | null;
}

function tls_socket_from_platform(platform: unknown): PeerSocket | null {
	const p = platform as { req?: { socket?: PeerSocket } } | null | undefined;
	return p?.req?.socket ?? null;
}

function first_xfcc_element_hash(value: string): string | null {
	// @why a verifying proxy set to overwrite `x-forwarded-client-cert` writes its own element first (test: test/comments-b-mtls.test.ts › an XFCC header proves the edge by its first element only)
	const first = value.split(',')[0] ?? '';
	for (const part of first.split(';')) {
		const [k, v] = part.split('=');
		if (k?.trim().toLowerCase() === 'hash' && v) return v.trim().replace(/^"|"$/g, '');
	}
	return null;
}

export function mtls(o: {
	pins: readonly string[];
	via: 'socket' | { header: string; format: 'sha256-hex' | 'xfcc' };
}): EdgeProof {
	const pins = new Set(o.pins.map(pin_of).filter((p) => p.length === 64));
	const pinned = (fp: string): EdgeProven => {
		const pin = pin_of(fp);
		return pins.has(pin) ? { ok: true, pin } : { ok: false, why: 'unpinned' };
	};
	return {
		name: 'mtls',
		pins: [...pins],
		prove(request, platform): EdgeProven {
			try {
				if (o.via === 'socket') {
					const socket = tls_socket_from_platform(platform);
					if (socket === null || socket.encrypted !== true) return { ok: false, why: 'no_tls' };
					const fp = socket.getPeerCertificate?.()?.fingerprint256;
					if (!fp) return { ok: false, why: 'no_cert' };
					if (socket.authorized !== true) return { ok: false, why: 'unverified' };
					return pinned(fp);
				}
				const value = request.headers.get(o.via.header);
				if (value === null || value === '') return { ok: false, why: 'no_proxy_header' };
				const fp = o.via.format === 'xfcc' ? first_xfcc_element_hash(value) : value;
				return fp === null ? { ok: false, why: 'no_cert' } : pinned(fp);
				// oxlint-disable-next-line ogygia/no-silent-failures -- `prove` never throws (§3.1): a socket that cannot be read proves nothing, and the request is answered as unproven
			} catch {
				return { ok: false, why: 'unverified' };
			}
		}
	};
}
