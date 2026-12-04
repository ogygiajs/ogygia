/**
 * A PAGE VIEW'S FACTS, KEPT FOR ITS HOLES (#2371, internal/notes/region-page-context.md).
 *
 * A page render that mints a hole reading `page.data` already holds the page's facts. Its holes
 * would look the page up again, each running the page's server loads. Instead the render keeps its
 * facts for a short while, in this process, at an address only the same browser asking for the
 * same version of the same page can name:
 *
 *  - the visitor: the cookies the browser carries next (the page request's, with its response's
 *    `Set-Cookie` applied), its `Authorization`, `Accept-Language` and `User-Agent`, and its
 *    address as Kit gives it;
 *  - the page: its href (path and search);
 *  - the version: the keyed tag its holes carry (`pv`), an HMAC of the page data under the region
 *    key, so nobody can make it without the page's HTML;
 *  - the key's fingerprint, so a version minted under another key never names it.
 *
 * Anything that differs is a miss, and a miss is the lookup a hole made before. Only a hit has to be
 * right: it needs the browser the page was rendered for, asking for the version minted for it.
 */
import { cache, clock, scope, type Cache, type Scope } from '@ogygia/machine';
import { createHash } from 'node:crypto';
import { sign } from './hmac.ts';
import { signing_key } from './signing-key.ts';
import type { PageFacts } from './page-facts.ts';

/** How long a page view's facts are kept for its holes, ms. */
export const FACTS_KEPT_MS = 30_000;
/** The most a process keeps of page views' facts, by the length of their JSON. */
export const FACTS_KEPT_BYTES = 16_000_000;

/** The keyed version of a page's data (its JSON text): 64 bits of an HMAC under the region key,
 *  as 16 hex characters. The same data gives the same version, so a refresh that changed nothing
 *  keeps every hole's address. */
export function facts_version(json: string): string {
	return sign(signing_key().secret, `ogygia:page-version\n${json}`).slice(0, 16);
}

type Jar = [name: string, value: string][];

/** The cookies a `Cookie` header carries, as written (not decoded). */
export function cookie_jar(header: string | null): Jar {
	const jar: Jar = [];
	if (!header) return jar;
	for (const part of header.split(';')) {
		const eq = part.indexOf('=');
		const name = (eq === -1 ? '' : part.slice(0, eq)).trim();
		const value = (eq === -1 ? part : part.slice(eq + 1)).trim();
		if (name || value) jar.push([name, value]);
	}
	return jar;
}

/** `jar` with each `Set-Cookie` applied, as the browser's next request carries it: a cookie set
 *  replaces every one of its name, one already expired is gone. Its path and domain are not read:
 *  a cookie the next request does not carry makes a miss. */
export function jar_after(jar: Jar, set_cookies: readonly string[]): Jar {
	let next = jar;
	for (const line of set_cookies) {
		const parts = line.split(';');
		const pair = parts[0];
		const eq = pair.indexOf('=');
		if (eq === -1) continue;
		const name = pair.slice(0, eq).trim();
		const value = pair.slice(eq + 1).trim();
		let gone = false;
		for (let i = 1; i < parts.length; i++) {
			const attr = parts[i].trim();
			const at = attr.indexOf('=');
			const key = (at === -1 ? attr : attr.slice(0, at)).toLowerCase();
			const v = at === -1 ? '' : attr.slice(at + 1).trim();
			if (key === 'max-age' && Number(v) <= 0) gone = true;
			if (key === 'expires' && Date.parse(v) <= clock.wall()) gone = true;
		}
		next = next.filter(([n]) => n !== name);
		if (!gone) next.push([name, value]);
	}
	return next;
}

/** Who asks: a hash of what Kit's handle and loads see of the browser. */
export function visitor_of(jar: Jar, headers: Headers, address: string | null): string {
	const get = (name: string) => Headers.prototype.get.call(headers, name);
	const cookies = jar.map(([name, value]) => `${name}=${value}`).sort();
	return createHash('sha256')
		.update(
			JSON.stringify([
				cookies,
				get('authorization'),
				get('accept-language'),
				get('user-agent'),
				address
			]),
			'utf8'
		)
		.digest('hex');
}

/** Where a page view's facts are kept: its visitor, page, version, and the key that made it. */
export function facts_address(visitor: string, page: URL, version: string): string {
	return `${signing_key().fp}\n${visitor}\n${page.origin}${page.pathname}${page.search}\n${version}`;
}

type Kept = { facts: PageFacts; weight: number };

/** The process's kept facts: bounded by size, each kept {@link FACTS_KEPT_MS}. */
export class KeptFacts {
	static #held: KeptFacts | undefined;
	static get(): KeptFacts {
		return (KeptFacts.#held ??= new KeptFacts());
	}
	static reset(): void {
		const held = KeptFacts.#held;
		KeptFacts.#held = undefined;
		if (held) held.#life.close();
	}
	readonly #life: Scope = scope();
	readonly #kept: Cache<string, Kept> = cache<string, Kept>({
		name: 'kept page facts',
		max: FACTS_KEPT_BYTES,
		weigh: (kept) => kept.weight,
		keep: FACTS_KEPT_MS,
		owner: this.#life
	});

	/** Keeps `facts` (`weight`: the length of their JSON) at `address`. */
	keep(address: string, facts: PageFacts, weight: number): void {
		this.#kept.set(address, { facts, weight });
	}

	/** The facts kept at `address`, if any. */
	at(address: string): PageFacts | undefined {
		return this.#kept.get(address)?.facts;
	}
}
