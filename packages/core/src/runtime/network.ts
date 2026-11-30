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
export const WAIT_ONLINE = 'online';
/** {@link next_try}: the tries ran out; the failure is final, and said. */
export const GIVE_UP = 'give-up';

/**
 * What a download that failed does next, once `tries` of `rule` failed: wait for the network when
 * the failure was the network's (`network`) and the browser is offline, else try again after the
 * rule's backoff (the ms returned) while tries are left, else give up.
 */
export function next_try(
	network: boolean,
	tries: number,
	rule: Policy
): typeof WAIT_ONLINE | typeof GIVE_UP | number {
	if (network && browser_offline()) return WAIT_ONLINE;
	if (tries >= rule.attempts) return GIVE_UP;
	return backoffAfter(rule, tries);
}
