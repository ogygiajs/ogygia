/**
 * KIT'S PUBLIC ENV ON A PAGE KIT NEVER STARTS (KIT-PUBLIC-ENV). Kit's browser `$app/env/public`
 * (and Kit 2's `$env/dynamic/public`) reads its dynamic public variables from Kit's boot payload, which only Kit's client boot fills.
 * On a csr=false page that boot never runs, so the compiler makes the module read this instead
 * (compiler kit-patches.ts): the env the server rendered for the page, written as the
 * `application/ogygia-env` side channel (server/env-seed.ts `env_seed_script`) with the build that
 * wrote it. Only Kit's patched module imports it, so a page whose islands never import Kit's env
 * never loads it. Kit's module runs as soon as a region's module runs, which can be before any lazy
 * chunk took the boot's link, so it finds the channel on its own, by the mark of the document's head
 * runtime script (RESPONSE-MARK), and imports nothing of the runtime's. An island the runtime runs
 * before its page is the open one (a region the server renders later, a remote answer's, a router
 * prefetch's) reads an empty env and says `kit_env_missing` (#2219), and so does a region of another
 * build (a federated peer's, #2221).
 *
 * @packageDocumentation
 */
import { parse } from 'devalue';

/** The side channel the server writes the env into. */
export const KIT_ENV_SELECTOR = 'script[type="application/ogygia-env"]';
// oxlint-disable-next-line ogygia/markup-from-vocabulary -- the head runtime script, spelled here: wire-markup.ts is a boot module, which this lazy chunk must not import; test/browser/kit-env-unlinked.test.ts holds the spelling to OGYGIA_RUNTIME
export const KIT_ENV_RUNTIME_SELECTOR = 'script[data-ogygia-runtime]';
// oxlint-disable-next-line ogygia/markup-from-vocabulary -- the attribute of a response's mark, as above; the test holds it to RESPONSE_MARK
export const KIT_ENV_MARK_ATTR = 'data-og-mark';

type Missing = 'absent' | 'unreadable' | 'other-build' | 'unfetched';

/** What the runtime loaded of one app's `env.js` (runtime/env-need.ts): its env, or that it could
 *  not be loaded. */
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

/** The env channel bearing `doc`'s mark, or null: RESPONSE-MARK's `server_channel`, spelled again
 *  with no import of the runtime's. */
export function env_channel(doc: Document): Element | null {
	const mark = doc.head?.querySelector(KIT_ENV_RUNTIME_SELECTOR)?.getAttribute(KIT_ENV_MARK_ATTR);
	if (!mark) return null;
	for (const el of doc.querySelectorAll(KIT_ENV_SELECTOR))
		if (el.getAttribute(KIT_ENV_MARK_ATTR) === mark) return el;
	return null;
}

const is_record = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object';

/** The public env of the app the module at `at` belongs to, as Kit would have put it in its payload:
 *  the `env.js` the runtime loaded for it before the module ran (runtime/env-need.ts), else the
 *  channel the server sent this document, when `build` wrote it. An empty env, said with
 *  `kit_env_missing`, where its `env.js` did not load, or there is neither. */
export function kit_env(build: string, at = ''): Record<string, unknown> {
	const fetched = env_store().get(env_home(at) ?? '');
	if (fetched?.kind === 'env') return fetched.env;
	if (fetched?.kind === 'failed') return missing('unfetched', fetched.cause);
	const el = typeof document === 'undefined' ? null : env_channel(document);
	if (el === null) return missing('absent');
	let sent: unknown;
	try {
		sent = parse(el.textContent ?? '');
	} catch (e) {
		return missing('unreadable', e);
	}
	if (!is_record(sent) || !is_record(sent.env)) return missing('unreadable');
	if (sent.build !== build) return missing('other-build');
	return sent.env;
}
