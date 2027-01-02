/** One move of a keyed world: the whole of it, or `keys`, at the stamp it moved to. */
export interface Move {
	all: boolean;
	keys: number[];
	at: number;
}

/** What a history of moves, oldest first, says of its keys. */
export class MovesMade {
	static is_whole(this: void, m: Move): boolean {
		return m.all;
	}

	/** The stamp of the last move of `k` past the move at `after`, or 0. */
	static last_move(this: void, hist: readonly Move[], after: number, k: number): number {
		for (let i = hist.length - 1; i > after; i--) if (hist[i]!.keys.includes(k)) return hist[i]!.at;
		return 0;
	}

	/** How many of `keys` the newest move of `hist` folded, by raising the floor from `from` to
	 *  `to`: those it does not move itself, last moved after `from` and no later than `to`. */
	static folded(
		this: void,
		hist: readonly Move[],
		keys: readonly number[],
		from: number,
		to: number
	): number {
		const newest = hist.at(-1)?.keys ?? [];
		const last_whole = hist.findLastIndex(MovesMade.is_whole);
		let n = 0;
		for (const k of keys) {
			if (newest.includes(k)) continue;
			const last = MovesMade.last_move(hist, last_whole, k);
			if (last > from && last <= to) n++;
		}
		return n;
	}
}
