/**
 * One `Set-Cookie` line, its bytes fixed here: what core writes for the state an owner persists
 * at the answer, and what an edge writes for the `og-vid` it mints (`ogygia/edge-cookie`), so the
 * two agree byte for byte. No imports: an edge bundle carries it whole.
 *
 * @packageDocumentation
 */

/** What a line is made of: a vary owner's `PersistLine`, without its reason. */
export interface CookieLineParts {
	readonly name: string;
	readonly value: string;
	readonly maxAge: number;
	readonly httpOnly: boolean;
	readonly sameSite: 'lax' | 'strict' | 'none';
	readonly path?: string;
}

const SAME_SITE = { lax: 'Lax', strict: 'Strict', none: 'None' } as const;

/** `name=value; Path=…; Max-Age=…[; HttpOnly]; SameSite=…[; Secure]`. The value is URI-encoded,
 *  as Kit's `cookies.serialize` encodes it; `SameSite=None` is always `Secure`. */
export function cookie_line(parts: CookieLineParts, secure: boolean): string {
	const max_age = Math.max(0, Math.floor(parts.maxAge));
	const http_only = parts.httpOnly ? '; HttpOnly' : '';
	const secured = secure || parts.sameSite === 'none' ? '; Secure' : '';
	return `${parts.name}=${encodeURIComponent(parts.value)}; Path=${parts.path ?? '/'}; Max-Age=${max_age}${http_only}; SameSite=${SAME_SITE[parts.sameSite]}${secured}`;
}
