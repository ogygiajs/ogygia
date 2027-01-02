/**
 * Small helpers the package shares: dev detection, "E dev / W prod" codes, charsets, a value's
 * exact text, base64url and the 64-bit id hash.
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

/** A text that two values share only when they are equal: JSON with object keys sorted, and the
 *  values JSON has no text for (`undefined`, `NaN`, a bigint, a date, a map, a set) written outside
 *  quotes. Undefined for a value whose parts cannot all be seen: an instance of a class, a function,
 *  a symbol, an object that holds itself. */
export function exact_text(v: unknown, inside: readonly object[] = []): string | undefined {
	if (typeof v === 'string') return JSON.stringify(v);
	if (typeof v === 'bigint') return `${v}n`;
	if (Object.is(v, -0)) return '-0';
	if (typeof v === 'symbol' || typeof v === 'function') return undefined;
	if (v === null || typeof v !== 'object') return String(v);
	if (inside.includes(v)) return undefined;
	const within = [...inside, v];
	const list = (items: Iterable<unknown>): string | undefined => {
		const texts = Array.from(items, (item) => exact_text(item, within));
		return texts.includes(undefined) ? undefined : `[${texts.join(',')}]`;
	};
	if (Array.isArray(v)) return list(v);
	const proto: unknown = Object.getPrototypeOf(v);
	if (proto === Date.prototype) return `Date(${(v as Date).getTime()})`;
	const tagged = (tag: string, items: Iterable<unknown>): string | undefined => {
		const text = list(items);
		return text === undefined ? undefined : `${tag}${text}`;
	};
	if (proto === Map.prototype) return tagged('Map', v as Map<unknown, unknown>);
	if (proto === Set.prototype) return tagged('Set', v as Set<unknown>);
	if (proto !== Object.prototype && proto !== null) return undefined;
	return tagged(
		'Object',
		Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))
	);
}

const FNV64_BASIS = 0xcbf29ce484222325n;
const FNV64_PRIME = 0x100000001b3n;
const MASK64 = 0xffffffffffffffffn;

/** FNV-1a 64 over UTF-8, in base 36: event and batch ids (§15.4), a payload's page key (§5.2). */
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
