/**
 * `og-a` (§9.2): one signed cookie of stored assignments, and the `stored()` adapter that answers
 * from it. The writer is origin's `persist` alone (§9.1).
 *
 * @internal
 *
 * @packageDocumentation
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { clock, say } from '@ogygia/machine';
import { warn } from './messages.ts';
import { read_entry } from './pure-core.ts';
import type { PersistLine } from '@ogygia/core/plugin';
import type { Adapter, Answers, Query } from './types.ts';
import { b64url, ENTRY_RE, fail, from_b64url, secrets_of, VARIANT_RE } from './util.ts';

/** One stored assignment. */
export interface Entry {
	readonly name: string;
	readonly variant: string;
	readonly revision: number;
	readonly week: number;
}

/** `stored()`'s options with their defaults. */
export interface StoredConfig {
	readonly cookie: string;
	readonly secrets: readonly string[];
	readonly maxAge: number;
	readonly maxEntries: number;
	readonly maxBytes: number;
	readonly idleWeeks: number;
}

/** What marks a built-in adapter, and which one it is: `by` comes from it (§5.4). */
export const BUILTIN: unique symbol = Symbol.for('ogygia.flags.builtin');
/** The `stored()` adapter's config. */
export const STORED: unique symbol = Symbol.for('ogygia.flags.stored');

const DAY_MS = 86_400_000;
const TAG = 'flags:stored\0';

/** The week of an instant: `floor(epochDays / 7)`. */
export function week_of(now: number): number {
	return Math.floor(now / DAY_MS / 7);
}

/** The cookie's payload: entries sorted by name. */
export function payload_of(entries: Iterable<Entry>): string {
	return [...entries]
		.sort(by_name)
		.map((e) => `${e.name}~${e.variant}~${e.revision.toString(36)}~${e.week.toString(36)}`)
		.join(',');
}

function mac(payload: string, secret: string): Buffer {
	return createHmac('sha256', secret).update(`${TAG}${payload}`).digest().subarray(0, 16);
}

function by_name(a: Entry, b: Entry): number {
	if (a.name < b.name) return -1;
	return a.name > b.name ? 1 : 0;
}

/** A signed `og-a` value for `entries`, signed with the first secret. */
export function encode(entries: Iterable<Entry>, secret: string): string {
	const payload = payload_of(entries);
	return `3.${b64url(new TextEncoder().encode(payload))}.${b64url(mac(payload, secret))}`;
}

/** What a cookie value parses to. `forged`: it parses but verifies under no secret. */
export type Parsed =
	| { readonly state: 'none' }
	| { readonly state: 'ok'; readonly entries: ReadonlyMap<string, Entry>; readonly payload: string }
	| { readonly state: 'forged'; readonly parses: boolean };

/** Parses and verifies a cookie value under every secret (`timingSafeEqual`). "A cookie whose
 *  signature no listed secret verifies is ignored whole." "Every listed secret verifies, so a
 *  cookie signed before a rotation still reads." */
export function decode(value: string | undefined, secrets: readonly string[]): Parsed {
	if (value === undefined || value === '') return { state: 'none' };
	const parts = value.split('.');
	if (parts.length !== 3 || parts[0] !== '3') return { state: 'forged', parses: false };
	const payload = from_b64url(parts[1]!);
	const sig = /^[A-Za-z0-9_-]+$/.test(parts[2]!) ? Buffer.from(parts[2]!, 'base64url') : null;
	if (payload === undefined || sig === null || sig.length !== 16)
		return { state: 'forged', parses: false };
	const entries = parse_payload(payload);
	if (entries === null) return { state: 'forged', parses: false };
	const ok = secrets.some((s) => timingSafeEqual(mac(payload, s), sig));
	if (!ok) return { state: 'forged', parses: true };
	return { state: 'ok', entries, payload };
}

function parse_payload(payload: string): Map<string, Entry> | null {
	const out = new Map<string, Entry>();
	if (payload === '') return out;
	for (const item of payload.split(',')) {
		const p = item.split('~');
		if (p.length !== 4) return null;
		const [name, variant, rev, week] = p as [string, string, string, string];
		if (!ENTRY_RE.test(name) || !VARIANT_RE.test(variant)) return null;
		if (!/^[0-9a-z]+$/.test(rev) || !/^[0-9a-z]+$/.test(week)) return null;
		out.set(name, { name, variant, revision: parseInt(rev, 36), week: parseInt(week, 36) });
	}
	return out;
}

/** `stored()`'s config from its options. */
export function stored_config(opts: {
	cookie?: string;
	secret: string | readonly (string | undefined)[];
	maxAge?: number;
	maxEntries?: number;
	maxBytes?: number;
	idleWeeks?: number;
}): StoredConfig {
	const secrets = secrets_of(opts?.secret);
	if (secrets.length === 0) fail('flags_secret_missing', { adapter: 'stored' });
	return {
		cookie: opts.cookie ?? 'og-a',
		secrets,
		maxAge: opts.maxAge ?? 180,
		maxEntries: opts.maxEntries ?? 48,
		maxBytes: opts.maxBytes ?? 3072,
		idleWeeks: opts.idleWeeks ?? 8
	};
}

const FULL = say({ max: 1 });
const FORGED_EVERY_MS = 60_000;
let forged_said_at = -Infinity;

function say_forged(parses: boolean): void {
	const now = clock.mono();
	if (now - forged_said_at < FORGED_EVERY_MS) return;
	forged_said_at = now;
	warn('flags_cookie_forged', { parses });
}

/** One chain's `og-a`: parsed on first use, changed by records, written once by `lines()`. */
export class Jar {
	readonly config: StoredConfig;
	#raw: string | undefined;
	#parsed: Parsed | undefined;
	readonly #sets = new Map<string, Entry>();

	constructor(config: StoredConfig, raw: string | undefined) {
		this.config = config;
		this.#raw = raw;
	}

	/** The verified entries (none for a forged cookie, said at most once a minute). */
	entries(): ReadonlyMap<string, Entry> {
		this.#parsed ??= decode(this.#raw, this.config.secrets);
		const p = this.#parsed;
		if (p.state === 'forged') {
			say_forged(p.parses);
			this.#parsed = { state: 'ok', entries: new Map(), payload: '\0forged' };
			return new Map();
		}
		return p.state === 'ok' ? p.entries : new Map();
	}

	/** The stored variant of `name` at `revision`, if any: "A stored entry decides only at its
	 *  flag's revision; a new revision decides again." */
	get(name: string, revision: number): string | undefined {
		const e = this.entries().get(name);
		return e && e.revision === revision ? e.variant : undefined;
	}

	/** The entry as it stands (a record of this chain included). */
	entry(name: string): Entry | undefined {
		return this.#sets.get(name) ?? this.entries().get(name);
	}

	/** Records `name`'s variant, stamped this week. */
	set(name: string, variant: string, revision: number, week: number): void {
		this.#sets.set(name, { name, variant, revision, week });
	}

	/** The `og-a` line, if the payload changed. `catalog`: the instance's complete catalog (null
	 *  while incomplete: cleanup drops nothing). `decided`: names decided this chain, by revision.
	 *  "Cleanup drops an entry only when its name is not in the app's complete catalog, never because
	 *  its route has not loaded yet." */
	line(
		now: number,
		catalog: ReadonlySet<string> | null,
		decided: ReadonlyMap<string, number>,
		dev: boolean,
		metric: (bytes: number, entries: number) => void
	): PersistLine | null {
		if (this.#sets.size === 0) return null;
		const before = this.entries();
		const p = this.#parsed;
		const original = p?.state === 'ok' ? p.payload : '';
		const next = new Map(before);
		for (const [name, e] of this.#sets) next.set(name, e);
		const week = week_of(now);
		for (const [name, e] of next) {
			const declared = !name.includes(':');
			if (declared && catalog !== null && !catalog.has(name)) next.delete(name);
			else if (decided.has(name) && decided.get(name) !== e.revision) next.delete(name);
			else if (week - e.week > this.config.idleWeeks) next.delete(name);
		}
		const kept = bound([...next.values()], this.config, new Set(this.#sets.keys()));
		if (kept.length < next.size)
			FULL.once('full', () =>
				warn('flags_cookie_full', { entries: next.size, bytes: this.config.maxBytes })
			);
		const payload = payload_of(kept);
		if (payload === original) return null;
		const value = encode(kept, this.config.secrets[0]!);
		metric(value.length, kept.length);
		return {
			name: this.config.cookie,
			value,
			maxAge: this.config.maxAge * 86400,
			httpOnly: true,
			sameSite: 'lax',
			path: '/',
			why: dev ? 'flags: stored assignments (og-a)' : 'flags'
		};
	}
}

/** The entries kept under `maxEntries` and `maxBytes`: "`og-a` holds at most `maxEntries`
 *  entries; past it, the oldest stamp drops first" (ties by name). "An entry decided in this
 *  request is never dropped by the bound": the names in `active` are passed over. */
export function bound(
	entries: Entry[],
	c: { maxEntries: number; maxBytes: number },
	active: ReadonlySet<string> = new Set()
): Entry[] {
	const order = [...entries].sort((a, b) => a.week - b.week || (a.name < b.name ? -1 : 1));
	const size = (list: Entry[]) => 2 + Math.ceil((payload_of(list).length * 4) / 3) + 1 + 22;
	let at = 0;
	while (at < order.length && (order.length > c.maxEntries || size(order) > c.maxBytes)) {
		if (active.has(order[at]!.name)) at++;
		else order.splice(at, 1);
	}
	return order;
}

/** The variant an edge extracts for `name` at `revision` (the same code as `readEntry`). */
export function edge_entry(
	cookie: string | undefined,
	name: string,
	revision: number,
	now: number
): string | undefined {
	return read_entry(cookie, name, revision, now);
}

/** `stored()`: answers sticky queries kept by record from the signed `og-a` entry at the query's
 *  revision; a held query never (§7.2). The pipeline hands it the chain's jar. */
export function stored_adapter(
	config: StoredConfig,
	jar_of: (io: object) => Jar | undefined
): Adapter {
	const a = {
		name: 'stored',
		cookies: [config.cookie],
		[BUILTIN]: 'stored' as const,
		[STORED]: config,
		decide: {
			local: true as const,
			run(queries: readonly Query[], _ctx: unknown, io: object): Answers {
				const jar = jar_of(io);
				const out: Record<string, string> = {};
				if (!jar) return out;
				for (const q of queries) {
					if (!q.sticky || q.holdout) continue;
					const v = jar.get(q.name, q.revision);
					if (v !== undefined && q.variants.includes(v)) out[q.name] = v;
				}
				return out;
			}
		}
	};
	return a as unknown as Adapter;
}
