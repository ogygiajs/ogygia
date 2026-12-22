/**
 * The split check (§7.7, §17.4): each change between a committed catalog snapshot and the
 * declarations that moves assigned visitors under the same revision. `checkSplit` returns it in an
 * app's test; dev says it as `flags_split_moved` at the first members load.
 *
 * @internal
 *
 * @packageDocumentation
 */
import type { FlagInfo } from './types.ts';

/** One `flags_split_moved` entry. */
export type SplitMove = {
	readonly code: 'flags_split_moved';
	readonly flag: string;
	readonly change: string;
};

/** Each §7.7 change from `previous` to `current` marked "needs a new revision" that kept it. */
export function split_moves(
	previous: readonly FlagInfo[],
	current: readonly FlagInfo[],
	now: number
): readonly SplitMove[] {
	const before = new Map(previous.map((i) => [i.name, i]));
	const out: SplitMove[] = [];
	for (const info of current) {
		const was = before.get(info.name);
		if (!was || was.revision !== info.revision) continue;
		const moved = (change: string) =>
			out.push({ code: 'flags_split_moved', flag: info.name, change });
		if (was.variants.join() !== info.variants.join()) moved('variants changed');
		if (
			was.layer &&
			info.layer &&
			(info.layer.lanes[0] > was.layer.lanes[0] || info.layer.lanes[1] < was.layer.lanes[1])
		)
			moved('lanes narrowed or moved');
		if (info.keep === 'hash' && (info.traffic ?? 100) < (was.traffic ?? 100))
			moved('traffic lowered');
		const s0 = was.schedule?.start;
		const s1 = info.schedule?.start;
		if (s0 !== undefined && s0 <= now && (s1 === undefined ? false : s1 > s0))
			moved('start moved later while running');
		if (info.sticky && was.weights && info.weights && !monotone(was.weights, info.weights))
			moved('weights changed');
		if (running(info, now) && holdout_raised(was.holdouts ?? [], info.holdouts ?? []))
			moved('holdout raised');
	}
	return out;
}

/** A ramp that moves only control visitors: every treatment but the last-declared keeps its
 *  weight, and the last's does not fall (a two-arm split's one treatment is its last). */
function monotone(was: readonly number[], now: readonly number[]): boolean {
	if (was.length !== now.length) return false;
	for (let i = 1; i < now.length - 1; i++) if (now[i] !== was[i]) return false;
	return now.length < 2 || now.at(-1)! >= was.at(-1)!;
}

/** The member's schedule holds `now` (no schedule: it always runs). */
function running(info: FlagInfo, now: number): boolean {
	const s = info.schedule;
	return (s?.start === undefined || s.start <= now) && (s?.end === undefined || now < s.end);
}

/** A holdout in scope now holds more visitors, or draws them again: its share or its revision rose,
 *  or it is new. */
function holdout_raised(
	was: NonNullable<FlagInfo['holdouts']>,
	now: NonNullable<FlagInfo['holdouts']>
): boolean {
	return now.some((h) => {
		const before = was.find((b) => b.of === h.of);
		if (!before) return h.pct > 0;
		return h.pct > before.pct || h.revision > before.revision;
	});
}
