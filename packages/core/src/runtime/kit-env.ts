/**
 * KIT'S PUBLIC ENV ON A PAGE KIT NEVER STARTS (KIT-PUBLIC-ENV). Kit's browser `$app/env/public`
 * (and Kit 2's `$env/dynamic/public`) reads its dynamic public variables from Kit's boot payload,
 * which only Kit's client boot fills. On a csr=false page that boot never runs, so the compiler makes
 * the module read this instead (compiler kit-patches.ts), handing it its own URL: the env of the app
 * the module belongs to, as the runtime loaded it from that app's `env.js` before it ran the region
 * that needs it (./env-need.ts, the region's `needs="env"`). Only Kit's patched module imports this,
 * so a page whose islands never import Kit's env never loads it, and it imports nothing of the
 * runtime's: its warning's chunk loads only when it has something to say.
 *
 * @packageDocumentation
 */

/** Why a module reads an empty env: no `env.js` was loaded for its app (no region said it needs
 *  one), or the load failed. */
type Missing = 'absent' | 'unfetched';

/** What the runtime loaded of one app's `env.js` (./env-need.ts): its env, or that it could not be
 *  loaded. */
export type FetchedEnv =
	| { readonly kind: 'env'; readonly env: Record<string, unknown> }
	| { readonly kind: 'failed'; readonly cause: unknown };

/** Where the runtime keeps each app's `env.js`, by its home ({@link env_home}; `''`: the document's
 *  own app where no home is in the URL, as in dev). One global, as a federated peer's reader is its
 *  own build's copy of this module, and reads what the host's runtime loaded for it. */
export const KIT_ENV_STORE: unique symbol = Symbol.for('ogygia.kit-env') as never;

/** The store of each app's loaded `env.js`, made on the first ask. */
export function env_store(): Map<string, FetchedEnv> {
	const g = globalThis as unknown as Record<symbol, Map<string, FetchedEnv> | undefined>;
	return (g[KIT_ENV_STORE] ??= new Map());
}

const HOME_RE = /^(.*)\/(?:immutable\/|ogygia\/og-)/;

/** The home of the app a built file belongs to: the folder above its `immutable/` (Kit's chunks, an
 *  island's file) or its `ogygia/og-…` (an island's identity, the runtime): `<assets>/<app dir>`,
 *  absolute, `url` read against `base` (the document's own URL when none). Null for a URL with
 *  neither (dev), or one that does not parse. */
export function env_home(url: string, base?: string): string | null {
	let href: string;
	try {
		href = new URL(url, base ?? (typeof location === 'undefined' ? undefined : location.href)).href;
		// oxlint-disable-next-line ogygia/no-silent-failures -- not a URL: no home, the document's own app
	} catch {
		return null;
	}
	return HOME_RE.exec(href.split(/[?#]/, 1)[0]!)?.[1] ?? null;
}

function missing(why: Missing, cause?: unknown): Record<string, unknown> {
	// oxlint-disable-next-line ogygia/no-silent-failures -- a warning whose own chunk did not load is lost: the env still reads empty, and Kit's module still evaluates
	void import('../messages/lazy.ts').then(
		({ warn }) => warn('kit_env_missing', { why }, cause),
		() => {}
	);
	return {};
}

/** The public env of the app the module at `at` belongs to, as Kit would have put it in its payload:
 *  the `env.js` the runtime loaded for it before the module ran. An empty env, said with
 *  `kit_env_missing`, where none was loaded or the load failed. */
export function kit_env(at: string): Record<string, unknown> {
	const fetched = env_store().get(env_home(at) ?? '');
	if (fetched?.kind === 'env') return fetched.env;
	return fetched?.kind === 'failed' ? missing('unfetched', fetched.cause) : missing('absent');
}
