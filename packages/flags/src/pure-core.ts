/**
 * The pure decisions' code (`@ogygia/flags/pure` re-exports its public part): dependency-free, so
 * an edge runs it as origin does.
 *
 * @packageDocumentation
 */
import type { FlagProgram } from './pure.ts';

/** Which step of a pure program decided: the floor's `by` for it. */
export type PureBy =
	| 'no-identity'
	| 'schedule'
	| 'holdout'
	| 'layer'
	| 'traffic'
	| 'weights'
	| 'rollout';

/** A pure program's decision with the step that took it. Self-contained (it reads nothing outside
 *  its own body), so its source text is `decidePureSource`: an edge that cannot import a module runs
 *  the very same code. */
export function decide_program(
	p: FlagProgram,
	key: string,
	now: number
): { readonly variant: string; readonly by: PureBy } {
	const control = p.variants[0]!;
	const s = p.schedule;
	if (
		s !== undefined &&
		((s.start !== undefined && now < s.start) || (s.end !== undefined && now >= s.end))
	)
		return { variant: control, by: 'schedule' };
	if (key === '') return { variant: control, by: 'no-identity' };
	const pct = (text: string): number => {
		// oxlint-disable-next-line ogygia/one-hash -- the pure decision is dependency-free: an edge runs this body as source text
		let h = 0x811c9dc5;
		for (let i = 0; i < text.length; i++) {
			let c = text.charCodeAt(i);
			if (c >= 0xd800 && c < 0xdc00 && i + 1 < text.length) {
				const d = text.charCodeAt(i + 1);
				if (d >= 0xdc00 && d < 0xe000) {
					c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00);
					i++;
				}
			}
			if (c < 0x80) h = Math.imul(h ^ c, 0x01000193);
			else if (c < 0x800) {
				h = Math.imul(h ^ (0xc0 | (c >> 6)), 0x01000193);
				h = Math.imul(h ^ (0x80 | (c & 63)), 0x01000193);
			} else if (c < 0x10000) {
				h = Math.imul(h ^ (0xe0 | (c >> 12)), 0x01000193);
				h = Math.imul(h ^ (0x80 | ((c >> 6) & 63)), 0x01000193);
				h = Math.imul(h ^ (0x80 | (c & 63)), 0x01000193);
			} else {
				h = Math.imul(h ^ (0xf0 | (c >> 18)), 0x01000193);
				h = Math.imul(h ^ (0x80 | ((c >> 12) & 63)), 0x01000193);
				h = Math.imul(h ^ (0x80 | ((c >> 6) & 63)), 0x01000193);
				h = Math.imul(h ^ (0x80 | (c & 63)), 0x01000193);
			}
		}
		h ^= h >>> 16;
		h = Math.imul(h, 0x85ebca6b);
		h ^= h >>> 13;
		h = Math.imul(h, 0xc2b2ae35);
		h ^= h >>> 16;
		return (h >>> 0) % 10000;
	};
	for (const hold of p.holdouts ?? [])
		if (pct(`${hold.salt}${key}`) < Math.round(hold.pct * 100))
			return { variant: control, by: 'holdout' };
	const lane = p.lane;
	if (lane !== undefined) {
		const at = Math.floor((pct(`${lane.salt}${key}`) * lane.lanes) / 10000);
		if (at < lane.from || at >= lane.to) return { variant: control, by: 'layer' };
	}
	const traffic = p.traffic ?? 100;
	if (traffic < 100 && pct(`\0t${p.name}~${p.revision}:${key}`) >= Math.round(traffic * 100))
		return { variant: control, by: 'traffic' };
	const at = pct(`${p.name}~${p.revision}:${key}`);
	const split = p.split;
	if ('rollout' in split)
		return {
			variant: at < Math.round(split.rollout * 100) ? p.variants[1]! : control,
			by: 'rollout'
		};
	const w = split.weights;
	if (at < w[0]!) return { variant: control, by: 'weights' };
	let top = 10000;
	for (let i = 1; i < w.length; i++) {
		const bottom = top - w[i]!;
		if (at >= bottom) return { variant: p.variants[i]!, by: 'weights' };
		top = bottom;
	}
	return { variant: control, by: 'weights' };
}

/** The variant of `entry` in a stored cookie's value, if its revision matches; an entry source
 *  carries no program (F8). The HMAC is not checked (origin checks it, §2.8 "Poisoning"); a
 *  variant outside its schedule is caught by origin's recompute (private) and by `changesAt`.
 *  Self-contained, so its source text is `readEntrySource`. */
export function read_entry(
	cookie: string | undefined,
	entry: string,
	revision: number,
	_now: number
): string | undefined {
	if (cookie === undefined || !cookie.startsWith('3.')) return undefined;
	const end = cookie.indexOf('.', 2);
	if (end < 0) return undefined;
	const text = cookie.slice(2, end);
	const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
	const out: string[] = [];
	let bits = 0;
	let n = 0;
	for (let i = 0; i < text.length; i++) {
		const v = ALPHABET.indexOf(text[i]!);
		if (v < 0) return undefined;
		bits = (bits << 6) | v;
		n += 6;
		if (n >= 8) {
			n -= 8;
			out.push(String.fromCharCode((bits >> n) & 255));
		}
	}
	const want = revision.toString(36);
	for (const item of out.join('').split(',')) {
		const parts = item.split('~');
		if (parts.length === 4 && parts[0] === entry && parts[2] === want) return parts[1];
	}
	return undefined;
}

/** `decidePure` as source text, for edges that cannot import a module (the CloudFront generator,
 *  F8): `function decidePure(p, key, now)`, built from the same code; `PureSourceIsPure` checks they
 *  agree on every input. */
export const DECIDE_PURE_SOURCE: string = `function decidePure(p, key, now) { return (${String(decide_program)})(p, key, now).variant; }`;

/** `readEntry` as source text (F8): `function readEntry(cookie, entry, revision, now)`, built from
 *  the same code. */
export const READ_ENTRY_SOURCE: string = `function readEntry(cookie, entry, revision, now) { return (${String(read_entry)})(cookie, entry, revision, now); }`;

/** FNV-1a over the UTF-8 bytes of `s`, as an unsigned 32-bit integer. */
export function fnv1a32(s: string): number {
	const bytes = utf8(s);
	// oxlint-disable-next-line ogygia/one-hash -- the pure entry is dependency-free and hashes UTF-8 bytes, the edge's input
	let h = 0x811c9dc5;
	for (const b of bytes) h = Math.imul(h ^ b, 0x01000193);
	return h >>> 0;
}

/** Murmur3's 32-bit finalizer: spreads FNV's low bits, which alone are not independent (#76). */
export function fmix32(h: number): number {
	h ^= h >>> 16;
	h = Math.imul(h, 0x85ebca6b);
	h ^= h >>> 13;
	h = Math.imul(h, 0xc2b2ae35);
	h ^= h >>> 16;
	return h >>> 0;
}

/** Every hash's bucket: `fmix32(fnv1a32(s)) % 10000` (§5.4). */
export function pct(s: string): number {
	return fmix32(fnv1a32(s)) % 10000;
}

/** The UTF-8 bytes of `s`, with no Web API. */
export function utf8(s: string): number[] {
	const out: number[] = [];
	for (let i = 0; i < s.length; i++) {
		let c = s.charCodeAt(i);
		if (c >= 0xd800 && c < 0xdc00 && i + 1 < s.length) {
			const d = s.charCodeAt(i + 1);
			if (d >= 0xdc00 && d < 0xe000) {
				c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00);
				i++;
			}
		}
		if (c < 0x80) out.push(c);
		else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
		else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
		else
			out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
	}
	return out;
}
