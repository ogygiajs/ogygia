import type { RequestEvent } from '@sveltejs/kit';

/** Kit's cookies for `request` to `url`, as its server runtime makes them for an event. */
export declare function get_cookies(
	request: Request,
	url: URL
): { cookies: RequestEvent['cookies']; set_trailing_slash: (mode: string) => void };
