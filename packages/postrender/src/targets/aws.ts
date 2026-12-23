/**
 * AWS request signing for the CloudFront target (origin side only; §11.2, §9.6): SigV4 for the
 * CloudFront API (invalidations, distribution reads) and SigV4A for KeyValueStore writes, whose
 * ECDSA P-256 key is derived from the secret (NIST SP 800-108 counter-mode HMAC KDF), as AWS's
 * own signers do. Tested against AWS's published SigV4A test suite (aws-c-auth `get-vanilla`).
 *
 * @packageDocumentation
 */
import {
	createECDH,
	createHash,
	createHmac,
	createPrivateKey,
	sign,
	type KeyObject
} from 'node:crypto';

export interface AwsCredentials {
	readonly accessKeyId: string;
	readonly secretAccessKey: string;
	readonly sessionToken?: string;
}

const P256_N = BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551');

export const hex_sha256 = (data: string | Uint8Array): string =>
	createHash('sha256').update(data).digest('hex');
const hmac = (key: string | Uint8Array, data: string | Uint8Array): Buffer =>
	createHmac('sha256', key).update(data).digest();

/** `20150830T123600Z` and `20150830` of an epoch ms. */
export function amz_dates(now: number): { datetime: string; date: string } {
	const datetime = new Date(now)
		.toISOString()
		.replace(/[-:]/g, '')
		.replace(/\.\d{3}/, '');
	return { datetime, date: datetime.slice(0, 8) };
}

const enc_path = (path: string): string =>
	path
		.split('/')
		.map((s) => encodeURIComponent(decodeURIComponent(s)))
		.join('/');

const enc_rfc3986 = (s: string): string =>
	encodeURIComponent(s).replace(
		/[!'()*]/g,
		(c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
	);

/** The canonical request (one line per part, as SigV4 and SigV4A both sign). */
export function canonical_request(o: {
	method: string;
	path: string;
	query: URLSearchParams;
	headers: Readonly<Record<string, string>>;
	payload_hash: string;
}): { text: string; signed: string } {
	const names = Object.keys(o.headers)
		.map((h) => h.toLowerCase())
		.sort();
	const lower = Object.fromEntries(Object.entries(o.headers).map(([k, v]) => [k.toLowerCase(), v]));
	const query = [...o.query]
		.map(([k, v]) => [enc_rfc3986(k), enc_rfc3986(v)] as const)
		.sort((a, b) => (a[0] === b[0] ? cmp(a[1], b[1]) : cmp(a[0], b[0])))
		.map(([k, v]) => `${k}=${v}`)
		.join('&');
	const signed = names.join(';');
	const text = [
		o.method,
		enc_path(o.path),
		query,
		...names.map((n) => `${n}:${String(lower[n]).trim().replace(/\s+/g, ' ')}`),
		'',
		signed,
		o.payload_hash
	].join('\n');
	return { text, signed };
}

const cmp = (a: string, b: string): number => {
	if (a === b) return 0;
	return a < b ? -1 : 1;
};

export interface SignInput {
	readonly method: string;
	readonly url: URL;
	readonly headers: Readonly<Record<string, string>>;
	readonly body: string;
	readonly service: string;
	readonly now: number;
}

/** SigV4 (`AWS4-HMAC-SHA256`): the headers to send. */
export function sigv4(
	creds: AwsCredentials,
	region: string,
	req: SignInput
): Record<string, string> {
	const { datetime, date } = amz_dates(req.now);
	const payload_hash = hex_sha256(req.body);
	const headers: Record<string, string> = {
		...req.headers,
		host: req.url.host,
		'x-amz-content-sha256': payload_hash,
		'x-amz-date': datetime,
		...(creds.sessionToken ? { 'x-amz-security-token': creds.sessionToken } : {})
	};
	const c = canonical_request({
		method: req.method,
		path: req.url.pathname,
		query: req.url.searchParams,
		headers,
		payload_hash
	});
	const scope = `${date}/${region}/${req.service}/aws4_request`;
	const to_sign = ['AWS4-HMAC-SHA256', datetime, scope, hex_sha256(c.text)].join('\n');
	const k = hmac(
		hmac(hmac(hmac(`AWS4${creds.secretAccessKey}`, date), region), req.service),
		'aws4_request'
	);
	const signature = createHmac('sha256', k).update(to_sign).digest('hex');
	return {
		...headers,
		authorization: `AWS4-HMAC-SHA256 Credential=${creds.accessKeyId}/${scope}, SignedHeaders=${c.signed}, Signature=${signature}`
	};
}

/** The SigV4A private scalar of a key pair (AWS's derivation: counter-mode HMAC-SHA256 KDF over
 *  `AWS4A` + secret, retried with the next counter until the candidate is below n − 1). */
export function sigv4a_scalar(creds: AwsCredentials): bigint {
	const input = Buffer.from(`AWS4A${creds.secretAccessKey}`);
	const label = Buffer.from('AWS4-ECDSA-P256-SHA256');
	for (let counter = 1; counter <= 254; counter++) {
		const data = Buffer.concat([
			Buffer.from([0, 0, 0, 1]),
			label,
			Buffer.from([0]),
			Buffer.from(creds.accessKeyId),
			Buffer.from([counter]),
			Buffer.from([0, 0, 1, 0])
		]);
		const c = BigInt(`0x${hmac(input, data).toString('hex')}`);
		if (c <= P256_N - 2n) return c + 1n;
	}
	throw new Error('sigv4a: no key derived in 254 counters');
}

/** The SigV4A key pair: the private key and the public point's hex coordinates. */
export function sigv4a_key(creds: AwsCredentials): { key: KeyObject; x: string; y: string } {
	const d = Buffer.from(sigv4a_scalar(creds).toString(16).padStart(64, '0'), 'hex');
	const ecdh = createECDH('prime256v1');
	ecdh.setPrivateKey(d);
	const pub = ecdh.getPublicKey();
	const x = pub.subarray(1, 33);
	const y = pub.subarray(33, 65);
	const key = createPrivateKey({
		key: {
			kty: 'EC',
			crv: 'P-256',
			d: d.toString('base64url'),
			x: x.toString('base64url'),
			y: y.toString('base64url')
		},
		format: 'jwk'
	});
	return { key, x: x.toString('hex'), y: y.toString('hex') };
}

/** SigV4A (`AWS4-ECDSA-P256-SHA256`): the canonical request, the string to sign and the headers to
 *  send. The scope names no region; `x-amz-region-set` does. */
export function sigv4a(
	creds: AwsCredentials,
	region_set: string,
	req: SignInput,
	o: { readonly sign_body?: boolean } = {}
): { canonical: string; to_sign: string; headers: Record<string, string> } {
	const { datetime, date } = amz_dates(req.now);
	const payload_hash = hex_sha256(req.body);
	const headers: Record<string, string> = {
		...req.headers,
		host: req.url.host,
		'x-amz-date': datetime,
		'x-amz-region-set': region_set,
		...(o.sign_body === false ? {} : { 'x-amz-content-sha256': payload_hash }),
		...(creds.sessionToken ? { 'x-amz-security-token': creds.sessionToken } : {})
	};
	const c = canonical_request({
		method: req.method,
		path: req.url.pathname,
		query: req.url.searchParams,
		headers,
		payload_hash
	});
	const scope = `${date}/${req.service}/aws4_request`;
	const to_sign = ['AWS4-ECDSA-P256-SHA256', datetime, scope, hex_sha256(c.text)].join('\n');
	const signature = sign('sha256', Buffer.from(to_sign), {
		key: sigv4a_key(creds).key,
		dsaEncoding: 'der'
	}).toString('hex');
	return {
		canonical: c.text,
		to_sign,
		headers: {
			...headers,
			authorization: `AWS4-ECDSA-P256-SHA256 Credential=${creds.accessKeyId}/${scope}, SignedHeaders=${c.signed}, Signature=${signature}`
		}
	};
}
