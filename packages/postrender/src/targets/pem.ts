/**
 * A certificate's pin: the SHA-256 of its DER bytes, lower-case hex (§10.1). One function, so a
 * pin `check()` compares and one origin proves are the same.
 */
import { createHash } from 'node:crypto';

const PEM_RE = /-----BEGIN CERTIFICATE-----([\s\S]+?)-----END CERTIFICATE-----/;

/** The pin of the first certificate in `pem`; '' when it holds none. */
export function pem_sha256(pem: string): string {
	const m = PEM_RE.exec(pem);
	if (!m) return '';
	const der = Buffer.from(m[1]!.replace(/\s+/g, ''), 'base64');
	return createHash('sha256').update(der).digest('hex');
}
