/**
 * Route handlers for specs that read or rewrite what the network answers (`page.route` with
 * `route.fetch()`).
 *
 * @packageDocumentation
 */
import type { Request, Route } from '@playwright/test';
import { ROUTE_GONE_RE } from './re.ts';

/**
 * A `page.route` handler that ends quietly when its request is gone: the test ended and its page
 * closed while the handler was still on its way (fetching, reading the body, answering). There is
 * nothing left to answer, so that is not a failure. Any other error still fails the test.
 *
 * Playwright disposes a `route.fetch()` response when its context closes, and a handler still
 * reading it then throws `Response has been disposed`, which fails a test whose own checks all
 * passed.
 */
export function while_open(
	handler: (route: Route, request: Request) => Promise<unknown>
): (route: Route, request: Request) => Promise<void> {
	return async (route, request) => {
		try {
			await handler(route, request);
		} catch (e) {
			if (!(e instanceof Error) || !ROUTE_GONE_RE.test(e.message)) throw e;
		}
	};
}

const RESET_RE = /ECONNRESET|socket hang up/;
const ASKED_AGAIN: ReadonlySet<string> = new Set(['GET', 'HEAD']);

/**
 * The test's own read of what the server answers a routed request (`route.fetch`), asked again once
 * when its connection resets. The page never sees this read, so a reset here is no drop the page
 * should handle: it is the server closing a kept-alive connection as Playwright reuses it (#2929).
 * A second reset, a method that is not safe to ask twice, or any other failure is the test's.
 */
export async function test_fetch(
	route: Route,
	init?: Parameters<Route['fetch']>[0]
): ReturnType<Route['fetch']> {
	try {
		return await route.fetch(init);
	} catch (e) {
		const method = (init?.method ?? route.request().method()).toUpperCase();
		if (!(e instanceof Error) || !RESET_RE.test(e.message) || !ASKED_AGAIN.has(method)) throw e;
		return route.fetch(init);
	}
}
