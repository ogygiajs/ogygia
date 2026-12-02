/**
 * `@ogygia/federation/tools`: setting up and checking federation from a Node script. Mint a caller's
 * signing pair, probe a peer's endpoints, and write typed stubs for its widget catalog. Node only.
 *
 * @packageDocumentation
 */
import { generateKeyPairSync } from 'node:crypto';
import { dedent } from '@ogygia/core/plugin/utils';
import { net, scope } from '@ogygia/machine';
import { FRAGMENT_BASE, FRAGMENT_ROUTES_PATH } from './wire.ts';

/** A caller's Ed25519 signing pair: {@link mintKeys}. */
export interface MintedKeys {
	/** the env name prefix, e.g. `'SHELL'` */
	name: string;
	/** the private key, base64 PKCS8 DER: stays with the caller, as `federate({ key })` */
	signingKey: string;
	/** the public key, base64 SPKI DER: every app the caller talks to lists it in
	 *  `federate({ peers: { <name>: { key } } })` */
	publicKey: string;
	/** the pair as env lines: `export SHELL_SIGNING_KEY=…\nexport SHELL_PUBLIC_KEY=…\n` */
	env: string;
}

/** What a peer origin answers: {@link probePeer}. */
export interface PeerProbe {
	/** the origin probed */
	origin: string;
	/** its page endpoint (`/og/fragment/page`) to an unsigned request: `'signed'` (401: it verifies
	 *  signatures), `'open'` (200: it serves anyone), `'absent'` (404), `'unreachable'` (no answer in
	 *  time), or another status */
	pages: 'signed' | 'open' | 'absent' | 'unreachable' | number;
	/** its unsigned widget catalog (`/og/fragment/__catalog`); null when it serves none, or serves
	 *  something that is not one */
	catalog: { names: string[]; widgets: Record<string, { props?: string[] }> } | null;
}

const ENV_NAME_RE = /[^A-Z0-9]+/g;
const ENV_TRIM_RE = /^_|_$/g;
const PAGE_STATES: ReadonlyMap<number, PeerProbe['pages']> = new Map([
	[401, 'signed'],
	[200, 'open'],
	[404, 'absent']
]);

/**
 * Mint one Ed25519 signing pair for a federation caller, in the exact format `federate()` reads
 * (base64 PKCS8 DER private, base64 SPKI DER public). `name` (default `'ogygia'`) names the env
 * lines, upper-cased. It writes no file and keeps nothing: store the signing key in your secret
 * store, never in the repository.
 *
 * ```ts
 * import { mintKeys } from '@ogygia/federation/tools';
 * process.stdout.write(mintKeys('shell').env);
 * ```
 */
export function mintKeys(name?: string): MintedKeys {
	const raw = name || 'ogygia';
	const env_name = raw.toUpperCase().replace(ENV_NAME_RE, '_').replace(ENV_TRIM_RE, '') || 'OGYGIA';
	const { publicKey, privateKey } = generateKeyPairSync('ed25519');
	const signingKey = privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64');
	const public_key = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
	return {
		name: env_name,
		signingKey,
		publicKey: public_key,
		env: `${dedent`
			export ${env_name}_SIGNING_KEY=${signingKey}
			export ${env_name}_PUBLIC_KEY=${public_key}
		`}\n`
	};
}

/** The catalog a `__catalog` body holds, or null when it holds none. */
export function catalog_of(body: unknown): PeerProbe['catalog'] {
	const doc = body as { names?: unknown; widgets?: unknown } | null;
	if (!doc || typeof doc !== 'object') return null;
	if (!Array.isArray(doc.names) || !doc.names.every((n) => typeof n === 'string')) return null;
	const widgets =
		doc.widgets && typeof doc.widgets === 'object'
			? (doc.widgets as Record<string, { props?: string[] }>)
			: {};
	return { names: doc.names as string[], widgets };
}

/**
 * Probe a federated app's origin before writing `mount(peer)`, `peer.page()` or `peer.widget()`
 * code against it, or to check an exposed app: does its page endpoint verify signatures, and which
 * widgets does its catalog declare. It sends two unsigned GETs to the origin you name, nothing
 * else. Each waits at most `timeout` ms (default 10 s); a peer that does not answer in time is
 * `'unreachable'`. Aborting `signal` rejects with its reason.
 *
 * ```ts
 * import { probePeer, widgetStubs } from '@ogygia/federation/tools';
 * const peer = await probePeer('https://cms.example.com');
 * if (peer.pages === 'open') console.warn('its page endpoint serves unsigned requests');
 * if (peer.catalog) writeFileSync('src/lib/widgets.ts', widgetStubs(peer.catalog, peer.origin));
 * ```
 */
export async function probePeer(
	origin: string,
	options: { timeout?: number; signal?: AbortSignal } = {}
): Promise<PeerProbe> {
	const at = new URL(origin).origin;
	const timeout = options.timeout ?? 10_000;
	const call = scope();
	const ac = new AbortController();
	call.timeout(() => ac.abort(), timeout);
	const { signal } = options;
	if (signal) {
		signal.throwIfAborted();
		call.on(signal, 'abort', () => ac.abort());
	}
	const get = async (url: string): Promise<Response | null> => {
		try {
			return await net.fetch(url, { signal: ac.signal, headers: { accept: 'application/json' } });
		} catch (e) {
			signal?.throwIfAborted();
			if (ac.signal.aborted) return null;
			if (e instanceof TypeError) return null;
			throw e;
		}
	};
	try {
		const [page, listed] = await Promise.all([
			get(`${at}${FRAGMENT_ROUTES_PATH}?path=${encodeURIComponent('/')}`),
			get(`${at}${FRAGMENT_BASE}__catalog`)
		]);
		// oxlint-disable-next-line ogygia/no-silent-failures -- only the page endpoint's status is read
		await page?.body?.cancel().catch(() => {});
		let catalog: PeerProbe['catalog'] = null;
		if (listed?.ok) {
			try {
				catalog = catalog_of(JSON.parse(await listed.text()));
			} catch (e) {
				signal?.throwIfAborted();
				if (!(e instanceof SyntaxError) && !ac.signal.aborted) throw e;
			}
		} else {
			// oxlint-disable-next-line ogygia/no-silent-failures -- only the catalog's status is read
			await listed?.body?.cancel().catch(() => {});
		}
		signal?.throwIfAborted();
		return {
			origin: at,
			pages: page ? (PAGE_STATES.get(page.status) ?? page.status) : 'unreachable',
			catalog
		};
	} finally {
		call.close();
	}
}

/**
 * The typed stubs for a peer's widget catalog, as a module's source: a `WidgetName` union, the
 * `WIDGET_NAMES` list and each widget's `WidgetProps`. Commit it, and compare it with a fresh one
 * in CI: a renamed or removed widget then fails the build, not a page in production.
 *
 * ```ts
 * import { readFileSync } from 'node:fs';
 * import { probePeer, widgetStubs } from '@ogygia/federation/tools';
 * const { catalog, origin } = await probePeer('https://cms.example.com');
 * if (!catalog || widgetStubs(catalog, origin) !== readFileSync('src/lib/widgets.ts', 'utf8'))
 * 	process.exitCode = 1;
 * ```
 */
export function widgetStubs(catalog: NonNullable<PeerProbe['catalog']>, origin: string): string {
	const { names, widgets } = catalog;
	const union = names.length ? names.map((n) => JSON.stringify(n)).join(' | ') : 'never';
	const props_iface = names
		.map((n) => {
			const props = widgets?.[n]?.props ?? [];
			const shape = props.length
				? `{ ${props.map((p) => `${JSON.stringify(p)}?: string`).join('; ')} }`
				: 'Record<string, string>';
			return `\t${JSON.stringify(n)}: ${shape};`;
		})
		.join('\n');
	return `// generated by \`npx ogygia fragments ${origin}\` — do not edit
export type WidgetName = ${union};
export const WIDGET_NAMES = ${JSON.stringify(names)} as const;
export interface WidgetProps {
${props_iface}
}
`;
}
