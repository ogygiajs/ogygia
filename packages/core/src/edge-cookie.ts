/**
 * `ogygia/edge-cookie`: the `og-vid` line, one pure function with no imports, so an edge function
 * that mints the browser id writes the same bytes core's `browser:` owner persists at origin.
 *
 * @packageDocumentation
 */
import { cookie_line } from './server/cookie-line.ts';

/** The browser id's cookie: core's `browser:` owner keeps it. */
export const VID_COOKIE = 'og-vid';

/** The `Set-Cookie` line for the browser id `value`, kept `days` days: `og-vid=<value>; Path=/;
 *  Max-Age=<days × 86400>; HttpOnly; SameSite=Lax; Secure`. Core's `persist` and an edge's mint
 *  both write it. */
export function vidLine(value: string, days: number): string {
	return cookie_line(
		{ name: VID_COOKIE, value, maxAge: days * 86_400, httpOnly: true, sameSite: 'lax' },
		true
	);
}
