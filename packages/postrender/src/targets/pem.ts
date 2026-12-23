/**
 * A certificate's pin: the SHA-256 of its DER bytes, lower-case hex (§10.1). One function, so a
 * pin `check()` compares and one origin proves are the same.
 *
 * @packageDocumentation
 */
import { createHash, X509Certificate } from 'node:crypto';

const PEM_RE = /-----BEGIN CERTIFICATE-----([\s\S]+?)-----END CERTIFICATE-----/;

/** The pin of the first certificate in `pem`; '' when it holds none. */
export function pem_sha256(pem: string): string {
	const m = PEM_RE.exec(pem);
	if (!m) return '';
	const der = Buffer.from(m[1]!.replace(/\s+/g, ''), 'base64');
	return createHash('sha256').update(der).digest('hex');
}

/** The pin and expiry (epoch ms) of the first certificate in `pem`; null when it holds none, or
 *  none that parses. */
export function pem_cert(pem: string): { readonly pin: string; readonly notAfter: number } | null {
	const m = PEM_RE.exec(pem);
	if (!m) return null;
	try {
		const not_after = Date.parse(new X509Certificate(m[0]).validTo);
		return Number.isFinite(not_after) ? { pin: pem_sha256(pem), notAfter: not_after } : null;
		// oxlint-disable-next-line ogygia/no-silent-failures -- a certificate that does not parse has no pin: the caller refuses it
	} catch {
		return null;
	}
}
