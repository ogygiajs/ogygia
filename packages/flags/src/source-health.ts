import { say } from '@ogygia/machine';
import { warn } from './messages.ts';

const STREAK = 'source';
const streak = say({ max: 1 });
const failed = new WeakSet<Request>();

/**
 * A failure of the source for `request` (all of it, or one flag, which `openfeature()` reports while
 * it still answers the others): `flags_source_failed` is said once per failing streak. The streak
 * ends with a request the source served with no failure of its own (`source_answered`), whatever
 * other requests did meanwhile.
 */
export function source_failed(request: Request, error: unknown): void {
	failed.add(request);
	streak.once(STREAK, () => warn('flags_source_failed', error));
}

/** The source answered `request`: with no failure of its own, its streak ends. */
export function source_answered(request: Request): void {
	if (!failed.has(request)) streak.ok(STREAK);
}

/** A new source: no streak. */
export function source_reset(): void {
	streak.ok(STREAK);
}
