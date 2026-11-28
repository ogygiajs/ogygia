/**
 * KIT'S ENV BEFORE A PRERENDERED PAGE'S CODE (KIT-PUBLIC-ENV). A prerendered page's HTML is the
 * build's, so the server writes no env value into it, only its marked ask for the deployed one, with
 * the build that asks (server/env-seed.ts). Kit's patched `$app/env/public` reads its env as it first
 * runs (runtime/kit-env.ts), so on the page that asks, every import of app code the runtime starts
 * waits for Kit's `_app/env.js` ({@link app_code}): until it is in, or failed, or
 * `kit_env_load`'s deadline passed (said with `kit_env_missing`), or the page was left. A page that
 * asks for nothing waits for nothing. A navigation has the next page's env in before it swaps it in,
 * so only the page the document loaded with is ever held. The `kit-env` feature: in a boot only when
 * the app's client code can import `$app/env/public`.
 *
 * @packageDocumentation
 */
import { plainFlights } from '@ogygia/machine';
import { env_at } from 'ogygia:boot/kit-env-at';
import type { KitEnvAt } from '../contract/virtual-modules.ts';
import { import_file } from './import-again.ts';
import { code_url_or_refuse } from './code-origins.ts';
import { server_channel } from './response-mark.ts';
import { runtime_session } from './session.ts';
import { warn } from '../messages/core.ts';
import { kit_env_load } from '../policies.ts';
import { kit_env_slot, KIT_ENV_SERVED_TYPE, type KitEnvSlot } from '../kit-env-served.ts';

const SERVED_SELECTOR = `script[type="${KIT_ENV_SERVED_TYPE}"]`;

/**
 * The app's `env.js`, beside the `immutable` folder `module_url` (the boot's chunk) was served from,
 * so an app whose files moved to another folder finds it as Kit's relative paths do. The app's own
 * origin only: with assets on another host, or a chunk served from elsewhere, it is under
 * `paths.base`.
 */
export function kit_env_url(at: KitEnvAt, module_url: string, origin: string): string {
	if (at.assets === '' && module_url.startsWith(`${origin}/`)) {
		const end = module_url.indexOf(`/${at.app_dir}/immutable/`);
		if (end !== -1) return `${module_url.slice(0, end)}/${at.app_dir}/env.js`;
	}
	return `${origin}${at.base}/${at.app_dir}/env.js`;
}

type EnvLoads = { readonly get: (build: string) => Promise<unknown> };

const env_loads: EnvLoads = /* @__PURE__ */ plainFlights({
	name: 'kit env',
	run: (build: string) =>
		import_file<{ env?: KitEnvSlot['env'] } | null>(
			code_url_or_refuse(kit_env_url(env_at, import.meta.url, location.origin))
		).then((module) => {
			const env = module?.env;
			if (env === null || typeof env !== 'object') throw new Error('env.js exports no env');
			kit_env_slot(build).env = env;
		}),
	retry: kit_env_load
});

let own = '';
let held: Promise<unknown> | null = null;

/**
 * What `doc` (the open page, or a fetched one) needs before its code runs: `null`, nothing; a
 * promise, its `env.js`, true once it is in; `false`, another document, since Kit's env module of
 * this one already ran with no env and runs once. `say`: the page is the open one, or the one a
 * navigation goes to, so a failure is said. A fetched page's preload of the file goes: the runtime
 * asks for it here, and one put into the document after that is used by nobody.
 */
export function page_env(doc: Document, say: boolean): Promise<boolean> | null | false {
	const ask = server_channel(doc, SERVED_SELECTOR);
	const build = ask?.textContent || null;
	const slot = kit_env_slot(build ?? own);
	if (say) own = build ?? own;
	const preload = ask?.previousElementSibling;
	if (doc !== document && preload?.localName === 'link') preload.remove();
	if (slot.read === false) return false;
	if (build === null || slot.env || slot.read) return null;
	return env_loads.get(build).then(
		() => true,
		(error: unknown) => {
			if (say) {
				if (!slot.said) warn('kit_env_missing', { why: 'unserved' }, error);
				slot.said = true;
			}
			return false;
		}
	);
}

/** The open page's app code waits for the env it asks for, until it is in, given up, or the page is
 *  left (the boot does this before anything loads). */
export function hold_open_page(): void {
	const env = page_env(document, true);
	if (!env) return;
	held = runtime_session.visit.scope.task(() => env).then(() => (held = null));
}

/** The open page's code is held. */
export function holding(): boolean {
	return held !== null;
}

/** Runs `load`, an import that can reach app code, once the open page's env is in. Every such import
 *  the runtime starts goes through here (test/app-code-door.test.ts). */
export function app_code<T>(load: () => Promise<T>): Promise<T> {
	return held === null ? load() : held.then(load);
}
