/**
 * `overrides()` (§16): forced variants (`?og-exp`), who the request is (`?og-as`), QA links
 * (`?og-qa`) and the signed `og-exp` cookie that carries them to holes, data requests and remote
 * calls. Never recomputable, and the cookie is a bypass cookie.
 *
 * @internal
 *
 * @packageDocumentation
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { RequestEvent } from '@sveltejs/kit';
import { clock, random } from '@ogygia/machine';
import { warn } from './messages.ts';
import type { PersistLine } from '@ogygia/core/plugin';
import { BUILTIN } from './stored.ts';
import type { Adapter, Answers, QaAs, Query } from './types.ts';
import { b64url, cookie_of, fail, from_b64url, secrets_of } from './util.ts';
import { isDevServer } from '@ogygia/core/plugin/utils';

/** The `overrides()` adapter's config. */
export const OVERRIDES: unique symbol = Symbol.for('ogygia.flags.overrides');

/** `overrides()`'s options. */
export type OverridesOptions =
	| {
			allow?: (event: RequestEvent) => boolean;
			param?: string;
			cookie?: string;
			as?: boolean;
			secret: string | readonly (string | undefined)[];
	  }
	| { allow?: (event: RequestEvent) => boolean; param?: string; cookie: false; as?: false };

/** The config the pipeline reads. */
export interface OverridesConfig {
	readonly allow: (event: RequestEvent) => boolean;
	readonly param: string;
	readonly cookie: string | false;
	readonly as: boolean;
	readonly secrets: readonly string[];
}

/** What a chain is forced to. */
export interface Forcing {
	readonly set: ReadonlyMap<string, string>;
	readonly as: QaAs & { readonly key?: string };
	/** The cookie line the answer carries: set, clear, or none. */
	readonly line: { readonly value: string; readonly maxAge: number } | null;
}

const NOTHING_SET: ReadonlyMap<string, string> = new Map();
/** A chain nothing forces. */
export const NO_FORCING: Forcing = Object.freeze({ set: NOTHING_SET, as: {}, line: null });
const LINK_PARAM = 'og-qa';
const AS_PARAM = 'og-as';
const TAG = 'flags:qa\0';
const HOUR_S = 3600;
const LINK_MAX_MS = 7 * 86_400_000;
const INVALID_EVERY_MS = 60_000;
let invalid_said_at = -Infinity;

function say_invalid(): void {
	const now = clock.mono();
	if (now - invalid_said_at < INVALID_EVERY_MS) return;
	invalid_said_at = now;
	warn('flags_qa_link_invalid');
}

/** The config from `overrides()`'s options. */
export function overrides_config(opts: OverridesOptions): OverridesConfig {
	const cookie = opts.cookie === false ? false : (opts.cookie ?? 'og-exp');
	const secrets = 'secret' in opts ? secrets_of(opts.secret) : [];
	if (cookie !== false && secrets.length === 0)
		fail('flags_secret_missing', { adapter: 'overrides' });
	return {
		allow: opts.allow ?? (() => isDevServer()),
		param: opts.param ?? 'og-exp',
		cookie,
		as: opts.as === true,
		secrets
	};
}

/** `hero:bold,cms:a1:v2` (split on the last `:`). */
export function parse_set(text: string): Map<string, string> {
	const out = new Map<string, string>();
	for (const item of text.split(',')) {
		const at = item.lastIndexOf(':');
		if (at <= 0 || at === item.length - 1) continue;
		out.set(item.slice(0, at).trim(), item.slice(at + 1).trim());
	}
	return out;
}

/** `traits.segments:vip,holdout:1,fresh:1` (§16.1). */
export function parse_as(text: string): QaAs {
	const traits: Record<string, unknown> = {};
	let holdout: boolean | undefined;
	let fresh = false;
	for (const item of text.split(',')) {
		const at = item.indexOf(':');
		if (at <= 0) continue;
		const k = item.slice(0, at).trim();
		const v = item.slice(at + 1).trim();
		if (k.startsWith('traits.')) traits[k.slice(7)] = json_or_text(v);
		else if (k === 'holdout') holdout = v === '1';
		else if (k === 'fresh') fresh = v === '1';
	}
	return {
		...(Object.keys(traits).length ? { traits } : {}),
		...(holdout !== undefined ? { holdout } : {}),
		...(fresh ? { fresh } : {})
	};
}

function json_or_text(v: string): unknown {
	try {
		return JSON.parse(v);
		// oxlint-disable-next-line ogygia/no-silent-failures -- a forced value that is not JSON is the text itself
	} catch {
		return v;
	}
}

/** A QA link's signed payload. */
export interface Signed {
	/** Forced variants. */
	readonly e: Readonly<Record<string, string>>;
	readonly a?: QaAs & { readonly key?: string };
	/** Expiry, epoch ms. */
	readonly x: number;
}

function mac(payload: string, secret: string): Buffer {
	return createHmac('sha256', secret).update(`${TAG}${payload}`).digest().subarray(0, 16);
}

/** A signed QA payload (link and cookie share it). */
export function sign_qa(s: Signed, secret: string): string {
	const payload = JSON.stringify(s);
	return `1.${b64url(new TextEncoder().encode(payload))}.${b64url(mac(payload, secret))}`;
}

/** A verified QA payload, or null (bad signature or past its time). */
export function verify_qa(value: string, secrets: readonly string[], now: number): Signed | null {
	const parts = value.split('.');
	if (parts.length !== 3 || parts[0] !== '1') return null;
	const payload = from_b64url(parts[1]!);
	if (payload === undefined || !/^[A-Za-z0-9_-]+$/.test(parts[2]!)) return null;
	const sig = Buffer.from(parts[2]!, 'base64url');
	if (sig.length !== 16) return null;
	if (!secrets.some((s) => timingSafeEqual(mac(payload, s), sig))) return null;
	let s: Signed;
	try {
		s = JSON.parse(payload) as Signed;
		// oxlint-disable-next-line ogygia/no-silent-failures -- the HMAC verified, so no release signed it: it forces nothing, as an unsigned link does
	} catch {
		return null;
	}
	if (typeof s.x !== 'number' || s.x <= now || typeof s.e !== 'object' || s.e === null) return null;
	return s;
}

/** What `event` is forced to, under `c`. A request that is not allowed ignores the params and says
 *  nothing; a bad signature or an expired link is `flags_qa_link_invalid` (≤ 1/min). */
export function forcing_of(c: OverridesConfig, event: RequestEvent, now: number): Forcing {
	const url = event.url;
	const link = url.searchParams.get(LINK_PARAM);
	if (link !== null) {
		const s = verify_qa(link, c.secrets, now);
		if (s === null) {
			say_invalid();
			return NO_FORCING;
		}
		return from_signed(s, c, now, true);
	}
	const param = url.searchParams.get(c.param);
	const as_param = c.as ? url.searchParams.get(AS_PARAM) : null;
	if (param !== null || as_param !== null) {
		if (!c.allow(event)) return NO_FORCING;
		if (param === '')
			return { set: new Map(), as: {}, line: c.cookie === false ? null : { value: '', maxAge: 0 } };
		const set = parse_set(param ?? '');
		const as = as_param !== null ? with_key(parse_as(as_param)) : {};
		const s: Signed = { e: Object.fromEntries(set), a: as, x: now + HOUR_S * 1000 };
		return from_signed(s, c, now, true);
	}
	if (c.cookie === false) return NO_FORCING;
	const raw = cookie_of(event.request.headers.get('cookie'), c.cookie);
	if (raw === undefined || raw === '') return NO_FORCING;
	const s = verify_qa(raw, c.secrets, now);
	if (s === null) {
		say_invalid();
		return NO_FORCING;
	}
	return from_signed(s, c, now, false);
}

function with_key(as: QaAs): QaAs & { key?: string } {
	return as.fresh ? { ...as, key: random.uuid() } : as;
}

function from_signed(s: Signed, c: OverridesConfig, now: number, write: boolean): Forcing {
	const line =
		write && c.cookie !== false && c.secrets.length
			? {
					value: sign_qa({ ...s, x: Math.min(s.x, now + HOUR_S * 1000) }, c.secrets[0]!),
					maxAge: Math.max(1, Math.min(HOUR_S, Math.floor((s.x - now) / 1000)))
				}
			: null;
	return { set: new Map(Object.entries(s.e)), as: s.a ?? {}, line };
}

/** The `og-exp` line for an answer, if the chain set or cleared it. */
export function forcing_line(c: OverridesConfig, f: Forcing, dev: boolean): PersistLine | null {
	if (c.cookie === false || f.line === null) return null;
	return {
		name: c.cookie,
		value: f.line.value,
		maxAge: f.line.maxAge,
		httpOnly: true,
		sameSite: 'lax',
		path: '/',
		why: dev ? 'flags: QA overrides (og-exp)' : 'flags'
	};
}

/** A signed QA link's `og-qa` value. */
export function qa_value(
	c: OverridesConfig,
	set: ReadonlyMap<string, string>,
	as: QaAs | undefined,
	now: number,
	ttl_ms: number
): string | null {
	if (c.secrets.length === 0) return null;
	const x = now + Math.min(ttl_ms, LINK_MAX_MS);
	return sign_qa(
		{ e: Object.fromEntries(set), ...(as ? { a: with_key(as) } : {}), x },
		c.secrets[0]!
	);
}

/** `'1h'`, `'24h'`, `'7d'` in ms (at most 7 days). */
export function ttl_ms(ttl: string | undefined): number {
	const m = /^(\d+)(h|d)$/.exec(ttl ?? '24h');
	if (!m) return 86_400_000;
	const ms = Number(m[1]) * (m[2] === 'h' ? 3_600_000 : 86_400_000);
	return Math.min(ms, LINK_MAX_MS);
}

/** `overrides()`: local; answers the forced names. The pipeline hands it the chain's forcing. */
export function overrides_adapter(
	config: OverridesConfig,
	forcing_of_io: (io: object) => Forcing | undefined
): Adapter {
	const a = {
		name: 'overrides',
		cookies: config.cookie === false ? [] : [config.cookie],
		[BUILTIN]: 'overrides' as const,
		[OVERRIDES]: config,
		decide: {
			local: true as const,
			run(queries: readonly Query[], _ctx: unknown, io: object): Answers {
				const f = forcing_of_io(io);
				const out: Record<string, string> = {};
				if (!f) return out;
				for (const q of queries) {
					const v = f.set.get(q.name);
					if (v !== undefined) out[q.name] = v;
				}
				return out;
			}
		}
	};
	return a as unknown as Adapter;
}
