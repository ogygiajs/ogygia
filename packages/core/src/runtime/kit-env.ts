/**
 * KIT'S PUBLIC ENV ON A PAGE KIT NEVER STARTS (KIT-PUBLIC-ENV). Kit's browser `$app/env/public`
 * reads its dynamic public variables from Kit's boot payload, which only Kit's client boot fills.
 * On a csr=false page that boot never runs, so the compiler makes the module read this instead
 * (compiler kit-patches.ts): the env the server rendered for the page, written as the
 * `application/ogygia-env` side channel (server/env-seed.ts `env_seed_script`) with the build that
 * wrote it. Kit's patched module imports it, so a page whose islands never import Kit's env and that
 * asks for none never loads it. Kit's module runs as soon as a region's module runs, which can be
 * before any lazy chunk took the boot's link, so it finds the channel on its own, by the mark of the
 * document's head runtime script (RESPONSE-MARK), and imports nothing of the runtime's.
 *
 * A prerendered page's channel holds the build's values, and the page asks for the deployed server's,
 * which Kit serves as `_app/env.js`. This module loads it, at the build's own address, and keeps it:
 * nothing hands it an env, so no other code on the page can. The runtime starts the load and holds
 * the page's app code until it is in (kit-env-first.ts). Code the runtime does not hold reads the
 * build's values when it runs first, as on a page that does not ask, and it is said.
 *
 * An island the runtime runs before its page is the open one (a region the server renders later, a
 * remote answer's, a router prefetch's) reads an empty env and says `kit_env_missing` (#2219), and so
 * does a region of another build (a federated peer's, #2221).
 *
 * @packageDocumentation
 */
import { parse } from 'devalue';
import type { EnvRead, KitEnvAt, KitEnvReaderModule } from '../contract/virtual-modules.ts';

/** The side channel the server writes the env into. */
export const KIT_ENV_SELECTOR = 'script[type="application/ogygia-env"]';
// oxlint-disable-next-line ogygia/markup-from-vocabulary -- the head runtime script, spelled here: wire-markup.ts is a boot module, which this lazy chunk must not import; test/browser/kit-env-unlinked.test.ts holds the spelling to OGYGIA_RUNTIME
export const KIT_ENV_RUNTIME_SELECTOR = 'script[data-ogygia-runtime]';
// oxlint-disable-next-line ogygia/markup-from-vocabulary -- the attribute of a response's mark, as above; the test holds it to RESPONSE_MARK
export const KIT_ENV_MARK_ATTR = 'data-og-mark';

/** The server's ask, on a prerendered page, for the deployed server's env (`KIT_ENV_SERVED_TYPE`,
 *  spelled again: a lazy chunk imports no module of the boot's). */
export const KIT_ENV_SERVED_SELECTOR = 'script[type="application/ogygia-env-served"]';

type Env = Record<string, unknown>;
type Missing = 'absent' | 'unreadable' | 'other-build' | 'unserved';

function missing(why: Missing, cause?: unknown): Env {
	// oxlint-disable-next-line ogygia/no-silent-failures -- a warning whose own chunk did not load is lost: the env still reads empty, and Kit's module still evaluates
	void import('../messages/lazy.ts').then(
		({ warn }) => warn('kit_env_missing', { why }, cause),
		() => {}
	);
	return {};
}

/** The env channel bearing `doc`'s mark, or null: RESPONSE-MARK's `server_channel`, spelled again
 *  with no import of the runtime's. */
export function env_channel(doc: Document, selector: string = KIT_ENV_SELECTOR): Element | null {
	const mark = doc.head?.querySelector(KIT_ENV_RUNTIME_SELECTOR)?.getAttribute(KIT_ENV_MARK_ATTR);
	if (!mark) return null;
	for (const el of doc.querySelectorAll(selector))
		if (el.getAttribute(KIT_ENV_MARK_ATTR) === mark) return el;
	return null;
}

const is_record = (v: unknown): v is Env => v !== null && typeof v === 'object';

/**
 * The app's `env.js`, beside the `immutable` folder `module_url` (the reader's chunk) was served
 * from, so an app whose files moved to another folder finds it as Kit's relative paths do. The app's
 * own origin only: with assets on another host, or a chunk served from elsewhere, it is under
 * `paths.base`.
 */
export function kit_env_url(at: KitEnvAt, module_url: string, origin: string): string {
	if (at.assets === '' && module_url.startsWith(`${origin}/`)) {
		const end = module_url.indexOf(`/${at.app_dir}/immutable/`);
		if (end !== -1) return `${module_url.slice(0, end)}/${at.app_dir}/env.js`;
	}
	return `${origin}${at.base}/${at.app_dir}/env.js`;
}

/**
 * `build`'s reader, over `load_module` (the import of its app's `env.js`, whose address is the
 * build's). What it holds is its own: an env comes in by the marked channel or by that import, and
 * by no call (test: test/browser/kit-env-forged.test.ts).
 */
export function env_reader(
	build: string,
	load_module: (query: string) => Promise<unknown>
): KitEnvReaderModule {
	let served: Env | null = null;
	let loading: Promise<void> | null = null;
	let tries = 0;
	let read: EnvRead = 'unread';
	let said = false;

	const tell_unserved = (): boolean => !said && (said = true);

	const none = (why: Missing, cause?: unknown): Env => {
		read = 'none';
		return missing(why, cause);
	};

	return {
		env_read: () => read,
		tell_unserved,

		load_env() {
			if (loading !== null) return loading;
			const query = tries++ === 0 ? '' : `?og-retry=${tries - 1}`;
			const run = load_module(query).then((module) => {
				const env = is_record(module) ? module.env : null;
				if (!is_record(env)) throw new Error('env.js exports no env');
				served = env;
			});
			// oxlint-disable-next-line ogygia/no-silent-failures -- the failure is the caller's (`run` rejects to it): here it only lets a later call load again
			loading = run.catch((error: unknown) => {
				loading = null;
				throw error;
			});
			return loading;
		},

		kit_env() {
			if (typeof document === 'undefined') return missing('absent');
			const el = env_channel(document);
			const ask = env_channel(document, KIT_ENV_SERVED_SELECTOR);
			if (served !== null && (el === null || ask !== null)) {
				read = 'current';
				return served;
			}
			if (el === null) {
				if (ask === null) return none('absent');
				if (ask.textContent !== build) return missing('other-build');
				read = 'none';
				return tell_unserved() ? missing('unserved') : {};
			}
			let sent: unknown;
			try {
				sent = parse(el.textContent ?? '');
			} catch (e) {
				return none('unreadable', e);
			}
			if (!is_record(sent) || !is_record(sent.env)) return none('unreadable');
			if (sent.build !== build) return missing('other-build');
			read = ask === null ? 'current' : 'built';
			if (ask !== null && tell_unserved()) missing('unserved');
			return sent.env;
		}
	};
}
