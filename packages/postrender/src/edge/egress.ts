/**
 * Egress (§7.8): what every response gets on its way to the browser, hits included. After the
 * cache, never before: what the CDN stores is origin's verdict row verbatim.
 *
 * @packageDocumentation
 */
import { decisions, type Decisions } from '@ogygia/machine';
import { vidLine } from '@ogygia/core/edge-cookie';
import type { EdgeWalk } from './walk.ts';
import { NO_CACHE } from './key.ts';

export interface EgressInput {
	/** The walk is non-empty, or bypassed (never "the key differs from l."). */
	keyed: boolean;
	/** The response is a copy origin granted to this target. */
	granted: boolean;
	/** `!granted || og-key-granted === this request's key`. */
	keyMatches: boolean;
	minted: boolean;
}

export interface EgressPlan {
	/** og-*, tag headers, targeted headers, Vary: og-key. */
	readonly strip: true;
	readonly browser: 'no-store' | 'private, max-age=0' | 'as-is';
	readonly setVid: boolean;
	/** Into the log record (§17.9). */
	readonly error: 'key_ignored' | null;
}

const browser_of = (i: EgressInput): EgressPlan['browser'] => {
	if (i.granted && !i.keyMatches) return 'no-store';
	return i.keyed ? 'private, max-age=0' : 'as-is';
};

export const EGRESS: Decisions<EgressInput, EgressPlan> = decisions({
	name: 'postrender egress',
	inputs: {
		keyed: [false, true],
		granted: [false, true],
		keyMatches: [true, false],
		minted: [false, true]
	} as const,
	refuse: (i) =>
		!i.granted && !i.keyMatches
			? 'keyMatches is true by definition when the copy was not granted'
			: null,
	decide: (i): EgressPlan => ({
		strip: true,
		browser: browser_of(i),
		setVid: i.minted,
		error: i.granted && !i.keyMatches ? 'key_ignored' : null
	})
});

/** Headers that only a CDN reads: removed at egress with every `og-*` header. */
export const TARGETED_HEADERS: readonly string[] = [
	'cache-tag',
	'edge-cache-tag',
	'edge-control',
	'cdn-cache-control',
	'cloudflare-cdn-cache-control',
	'surrogate-control',
	'surrogate-key'
];

/** The plan for one response and the request's walk and key. */
export function egressPlan(res: Response, w: EdgeWalk | null, key: string): EgressPlan {
	const granted = res.headers.get('og-key-granted');
	return EGRESS.decide({
		keyed: key === NO_CACHE || (w !== null && w.walk.length > 0),
		granted: granted !== null,
		keyMatches: granted === null || granted === key,
		minted: w?.vid?.minted === true
	});
}

/** `Vary` without `og-key`; null when nothing is left. */
export function vary_without_key(vary: string | null): string | null {
	if (vary === null) return null;
	const rest = vary
		.split(',')
		.map((v) => v.trim())
		.filter((v) => v !== '' && v.toLowerCase() !== 'og-key');
	return rest.length ? rest.join(', ') : null;
}

/** A Fetch API response as the browser gets it under `plan`. "An answer that carries the edge's new
 *  `og-vid` cookie is never stored: the cookie is added on the way out." */
export function applyEgress(res: Response, plan: EgressPlan, w: EdgeWalk | null): Response {
	const headers = new Headers();
	for (const [k, v] of res.headers) {
		const name = k.toLowerCase();
		if (name.startsWith('og-') || TARGETED_HEADERS.includes(name) || name === 'set-cookie')
			continue;
		if (name === 'vary') {
			const kept = vary_without_key(v);
			if (kept !== null) headers.set('vary', kept);
			continue;
		}
		headers.append(k, v);
	}
	for (const c of res.headers.getSetCookie()) headers.append('set-cookie', c);
	if (plan.browser !== 'as-is') headers.set('cache-control', plan.browser);
	if (plan.setVid && w?.vid) headers.append('set-cookie', vidLine(w.vid.value, w.vid.days));
	return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}
