/**
 * KIT-PUBLIC-ENV, the runtime's loader: before it runs a region that says `needs="env"` (its code
 * imports Kit's `$app/env/public`, or Kit 2's `$env/dynamic/public`), the runtime loads the env module
 * Kit serves for the region's app, `<base>/<app dir>/env.js`, once per app for the document, and keeps
 * it where Kit's patched module reads it as it first runs (./kit-env.ts `env_store`). The URL is the
 * runtime's own, never the markup's: this app's is the path its Kit serves (`kit_env_url`) on the
 * document's origin; a federated peer's is beside its own files (`<its assets>/<app dir>/env.js`, from
 * the region's identity), so a peer's island reads the peer's env. A lazy chunk: a page whose regions
 * need no env never loads it, and the boot's graph never holds it.
 *
 * @packageDocumentation
 */
import { kit_env_url } from 'ogygia:boot/kit-env';
import { plainFlights, STALE } from '@ogygia/machine';
import { code_url, import_code } from './code-origins.ts';
import { env_home, env_store, type FetchedEnv } from './kit-env.ts';

/** This app's home: the folder above the runtime's own file (null in dev). */
const OWN = env_home(import.meta.url);

function own_url(): string {
	return new URL(kit_env_url, location.origin).href;
}

/** Whether `home` is this document's own app: no home (dev), the runtime's own, or the folder its
 *  Kit serves `env.js` from. */
function is_own(home: string): boolean {
	return home === '' || home === OWN || `${home}/env.js` === own_url();
}

const is_record = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object';

async function load(home: string): Promise<FetchedEnv> {
	const own = is_own(home);
	const url = code_url(own ? own_url() : `${home}/env.js`);
	let fetched: FetchedEnv;
	if (url === null)
		fetched = { kind: 'failed', cause: new Error(`env.js of ${home} is on no code origin`) };
	else
		try {
			const module = await import_code<{ env?: unknown }>(url);
			fetched = is_record(module.env)
				? { kind: 'env', env: module.env }
				: { kind: 'failed', cause: new Error(`${url} exports no env`) };
		} catch (cause) {
			fetched = { kind: 'failed', cause };
		}
	const store = env_store();
	store.set(home, fetched);
	if (own) {
		store.set('', fetched);
		if (OWN !== null) store.set(OWN, fetched);
	}
	return fetched;
}

/** One load of each app's env.js for the document, kept once it settled (a failed one too: Kit's
 *  module reads an empty env then, and says why). */
const loads = plainFlights({
	name: 'kit env',
	run: (home: string) => load(home),
	keep: () => Infinity
});

/** Settles once the env of the app `entry` (a region's identity, against `base`) belongs to is
 *  loaded, or could not be: never rejects, never waits on a load that can no longer happen. */
export function ready(entry: string, base?: string): Promise<void> {
	const home = env_home(entry, base) ?? '';
	return loads.get(home).then((got) => (got === STALE ? ready(entry, base) : undefined));
}
