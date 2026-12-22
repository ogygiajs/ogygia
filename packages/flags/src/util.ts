/**
 * Small helpers the package shares: dev detection, "E dev / W prod" codes, charsets, canonical
 * JSON, base64url and the 64-bit id hash.
 *
 * @internal
 *
 * @packageDocumentation
 */
import { OgygiaError, line } from './messages.ts';
import { FLAGS_ERRORS, FLAGS_WARNINGS } from './messages.ts';
import { utf8 } from './pure-core.ts';

type ErrorArgs<C extends keyof typeof FLAGS_ERRORS> = Parameters<(typeof FLAGS_ERRORS)[C]['text']>;

/** Dev (Vite's `import.meta.env.DEV`, true under vitest). */
export function is_dev(): boolean {
	return !!import.meta.env?.DEV;
}

/** An "E dev / W prod" code: thrown in dev, printed as a warning in production. */
export function said<C extends keyof typeof FLAGS_ERRORS>(code: C, ...args: ErrorArgs<C>): void {
	if (is_dev())
		throw new (OgygiaError as unknown as new (c: string, a?: unknown) => Error)(code, args[0]);
	console.warn((line as (c: string, a?: unknown) => string)(code, args[0]));
}

/** A warning code thrown in dev ("E dev" for a warning, §19), printed in production. */
export function said_warning<C extends keyof typeof FLAGS_WARNINGS>(
	code: C,
	...args: Parameters<(typeof FLAGS_WARNINGS)[C]['text']>
): void {
	const text = (line as (c: string, a?: unknown) => string)(code, args[0]);
	if (is_dev()) throw new Error(text);
	console.warn(text);
}

/** An error code, thrown in every build. */
export function fail<C extends keyof typeof FLAGS_ERRORS>(code: C, ...args: ErrorArgs<C>): never {
	throw new (OgygiaError as unknown as new (c: string, a?: unknown) => Error)(code, args[0]);
}

/** Instance ids. */
export const ID_RE: RegExp = /^[a-z0-9-]{1,32}$/;
/** Declared flag names: a namespace adds `ns/`. */
export const NAME_RE: RegExp = /^[a-z0-9@._/-]{1,96}$/;
/** Namespaces. */
export const NS_RE: RegExp = /^[a-z0-9@._/-]{1,64}$/;
/** Assignment names and every variant (the `og-a` entry charset, §9.2). */
export const ENTRY_RE: RegExp = /^[A-Za-z0-9_.:@/-]{1,96}$/;
/** Variants. */
export const VARIANT_RE: RegExp = /^[A-Za-z0-9_.:@/-]{1,64}$/;
/** The `header` option: an HTTP field name (RFC 9110 token). */
export const HEADER_RE: RegExp = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,64}$/;

/** JSON with object keys sorted, so equal values print alike. */
export function canonical_json(v: unknown): string {
	if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
	if (Array.isArray(v)) return `[${v.map(canonical_json).join(',')}]`;
	const o = v as Record<string, unknown>;
	const keys = Object.keys(o)
		.filter((k) => o[k] !== undefined)
		.sort();
	return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical_json(o[k])}`).join(',')}}`;
}

const FNV64_BASIS = 0xcbf29ce484222325n;
const FNV64_PRIME = 0x100000001b3n;
const MASK64 = 0xffffffffffffffffn;

/** FNV-1a 64 over UTF-8, in base 36: event and batch ids (§15.4). */
export function fnv1a64_36(s: string): string {
	let h = FNV64_BASIS;
	for (const b of utf8(s)) h = ((h ^ BigInt(b)) * FNV64_PRIME) & MASK64;
	return h.toString(36);
}

/** base64url of bytes, no padding. */
export function b64url(bytes: Uint8Array): string {
	return Buffer.from(bytes).toString('base64url');
}

/** base64url text to a string, or undefined when it is not base64url. */
export function from_b64url(s: string): string | undefined {
	if (!/^[A-Za-z0-9_-]*$/.test(s)) return undefined;
	return Buffer.from(s, 'base64url').toString('utf8');
}

/** The secrets a built-in takes: a string, or a list whose `undefined` entries are dropped. */
export function secrets_of(
	secret: string | readonly (string | undefined)[] | undefined
): readonly string[] {
	if (secret === undefined) return [];
	const list = typeof secret === 'string' ? [secret] : secret;
	return list.filter((s): s is string => typeof s === 'string' && s.length > 0);
}

/** A cookie's value in a Cookie header. */
export function cookie_of(header: string | null, name: string): string | undefined {
	if (!header) return undefined;
	for (const part of header.split(';')) {
		const eq = part.indexOf('=');
		if (eq < 0) continue;
		if (part.slice(0, eq).trim() === name) {
			const raw = part.slice(eq + 1).trim();
			try {
				return decodeURIComponent(raw);
				// oxlint-disable-next-line ogygia/no-silent-failures -- a value that is not percent-encoding is read as written
			} catch {
				return raw;
			}
		}
	}
	return undefined;
}

/** A time given as ISO 8601 with an offset, or epoch ms; undefined when it does not parse. */
export function time_of(t: string | number | undefined): number | undefined | null {
	if (t === undefined) return undefined;
	if (typeof t === 'number') return Number.isFinite(t) ? t : null;
	if (!/(Z|[+-]\d\d:?\d\d)$/.test(t)) return null;
	const ms = Date.parse(t);
	return Number.isFinite(ms) ? ms : null;
}
