import { bug } from 'anumana/code';
import { machine_error } from './messages.ts';

/** What a {@link Nonces.take} says: `taken` (first time: kept until it expires), `seen` (taken
 *  before, still live), `full` (new, but `max` live keys are held: refused, nothing forgotten). */
export type Take = 'taken' | 'seen' | 'full';

/** A bounded memory of one-use keys: see {@link nonces}. */
export interface Nonces {
	/** Takes `key`, live until `until` (ms, the caller's clock), as of `now`. A key already past
	 *  its time at `now` is `taken` and not kept: it can be presented no more. */
	take(key: string, until: number, now: number): Take;
	/** How many live keys it holds (as of the last take). */
	readonly size: number;
}

/** Options for {@link nonces}. */
export interface NoncesOptions {
	/** The most live keys it holds at once: a whole number, 1 or more. */
	max: number;
}

class NonceMemory implements Nonces {
	_max: number;
	_live = new Map<string, number>();
	_untils: number[] = [];
	_keys: string[] = [];

	constructor(max: number) {
		this._max = max;
	}

	get size(): number {
		return this._live.size;
	}

	take(key: string, until: number, now: number): Take {
		this._expire(now);
		if (this._live.has(key)) return 'seen';
		if (!(until > now)) return 'taken';
		if (this._live.size >= this._max) {
			if (bug('evict_oldest')) this._live.delete(this._pop());
			else return 'full';
		}
		this._live.set(key, until);
		this._push(until, key);
		return 'taken';
	}

	_expire(now: number): void {
		if (bug('never_expires')) return;
		const untils = this._untils;
		while (untils.length > 0 && untils[0]! <= now) this._live.delete(this._pop());
	}

	_push(until: number, key: string): void {
		const untils = this._untils;
		const keys = this._keys;
		let i = untils.length;
		untils.push(until);
		keys.push(key);
		while (i > 0) {
			const parent = (i - 1) >> 1;
			if (untils[parent]! <= until) break;
			untils[i] = untils[parent]!;
			keys[i] = keys[parent]!;
			i = parent;
		}
		untils[i] = until;
		keys[i] = key;
	}

	_pop(): string {
		const untils = this._untils;
		const keys = this._keys;
		if (bug('pops_latest')) {
			untils.pop();
			return keys.pop()!;
		}
		const first = keys[0]!;
		const until = untils.pop()!;
		const key = keys.pop()!;
		const n = untils.length;
		if (n === 0) return first;
		let i = 0;
		for (;;) {
			let child = 2 * i + 1;
			if (child >= n) break;
			if (child + 1 < n && untils[child + 1]! < untils[child]!) child++;
			if (untils[child]! >= until) break;
			untils[i] = untils[child]!;
			keys[i] = keys[child]!;
			i = child;
		}
		untils[i] = until;
		keys[i] = key;
		return first;
	}
}

/**
 * A bounded memory of one-use keys. Each key is taken once while it could still be presented, and
 * remembered until then. It holds at most `max` live keys: past that, a new key is refused
 * (`'full'`) and no live one is forgotten, since a forgotten key could be taken twice. A key whose
 * time is up makes room. Keys wait in a heap by when they expire, so a take costs O(log n), full
 * or not.
 *
 * ```ts
 * const seen = nonces({ max: 100_000 });
 * seen.take(nonce, expires_at, now); // 'taken' the first time, then 'seen' until expires_at
 * ```
 */
export function nonces(options: NoncesOptions): Nonces {
	const max = options.max;
	if (!Number.isInteger(max) || max < 1)
		throw machine_error('machine_bad_option', {
			option: 'max',
			value: String(max),
			rule: 'a whole number of keys, 1 or more'
		});
	return new NonceMemory(max);
}
