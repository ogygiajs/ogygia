/**
 * THE NETWORK, NOT THE SERVER (#891). A request that failed while the browser says it is offline
 * failed for the network: asking again on a timer only spends the tries, and giving up keeps a
 * fallback after the network is back. Such a failure waits for the `online` event instead (a hole's
 * fetch, an island's code: core.ts). An answer the server gave (an error status, a refusal) is no
 * network failure, and gives up as before.
 *
 * Online, a failed download is tried again after its policy's backoff until its tries run out
 * (#2271): the browser can say it is back online a moment before the socket that died fails the
 * request it held. A hole's fetch and an island's code both follow {@link next_try}.
 */
import { backoffAfter, type Policy } from '@ogygia/machine';
import { import_dropped, import_unknown, is_failed_import } from './import-again.ts';

/** The browser says it has no network (`navigator.onLine` is false). */
export function browser_offline(): boolean {
	return typeof navigator !== 'undefined' && navigator.onLine === false;
}

/** A request that got no response: `fetch` rejects with a TypeError (an abort is a DOMException,
 *  an error status an Error of the caller's own). */
export function no_response(err: unknown): boolean {
	return err instanceof TypeError;
}

/** {@link next_try}: wait for the browser's `online` event, then try with fresh tries. */
export const WAIT_ONLINE = -1;
/** {@link next_try}: the tries ran out; the failure is final, and said. */
export const GIVE_UP = -2;

/**
 * What a download that failed does next, once `tries` of `rule` failed: wait for the network when
 * the failure was the network's (`network`) and the browser is offline, else try again after the
 * rule's backoff (the ms returned, never negative) while tries are left, else give up.
 */
export function next_try(network: boolean, tries: number, rule: Policy): number {
	if (network && browser_offline()) return WAIT_ONLINE;
	if (tries >= rule.attempts) return GIVE_UP;
	return backoffAfter(rule, tries);
}

/** How a failed download went: no response came, or the browser is offline (`dropped`); a response
 *  came (`answered`: an error status, a stuck loader, or a first load its caller gave up on); its
 *  loader refused to ask, its URL on no origin the page loads code from (`refused`); its file came
 *  and its code threw as it ran (`threw`: no failed import, no refusal); or its loader knows no file
 *  to ask, so it cannot tell (`unknown`: a module that shares its chunk). */
export type DownloadVerdict = 'dropped' | 'answered' | 'refused' | 'threw' | 'unknown';

const refused = (error: unknown): boolean =>
	(error as { code?: unknown } | null)?.code === 'island_code_refused';

/**
 * THE rule for a download `error` that failed after `tries` tries of `rule`: an island's code (its
 * wake, core.ts) and a page's classes (./wire-classes.ts) both follow it. One that dropped waits for
 * the network while the browser is offline and is tried again on the rule's backoff
 * ({@link next_try}) until its tries run out. One that got an answer is given up at once, as no try
 * heals it; so is one whose loader cannot tell, as its loader can only ask for the same specifier
 * again, which the browser keeps failed.
 */
export async function download_next(
	error: unknown,
	tries: number,
	rule: Policy
): Promise<{ verdict: DownloadVerdict; next: number }> {
	let verdict: DownloadVerdict = 'answered';
	if (browser_offline() || (await import_dropped(error))) verdict = 'dropped';
	else if (import_unknown(error)) verdict = 'unknown';
	else if (refused(error)) verdict = 'refused';
	else if (!is_failed_import(error)) verdict = 'threw';
	return { verdict, next: verdict === 'dropped' ? next_try(true, tries, rule) : GIVE_UP };
}
