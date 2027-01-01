/**
 * `@ogygia/federation/tools`: setting up and checking federation from a Node script. Mint a caller's
 * signing pair, probe a peer's endpoints, and write typed stubs for its widget catalog. Node only.
 *
 * @packageDocumentation
 */
import { generateKeyPairSync } from 'node:crypto';
import { dedent } from '@ogygia/core/plugin/utils';
import { is_names, probe_peer } from './peer-probe.ts';
import { OgygiaError } from './tools-messages.ts';

/** A caller's ML-DSA-65 signing pair: {@link mintKeys}. */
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
	 *  time), or another status. A redirect is never followed: it reads as its status (a 3xx; probe
	 *  the origin it points to instead), and a catalog behind one reads as none. */
	pages: 'signed' | 'open' | 'absent' | 'unreachable' | number;
	/** its unsigned widget catalog (`/og/fragment/__catalog`); null when it serves none, or serves
	 *  something that is not one */
	catalog: { names: string[]; widgets: Record<string, { props?: string[] }> } | null;
}

const ENV_NAME_RE = /[^A-Z0-9]+/g;
const ENV_TRIM_RE = /^_|_$/g;
const DIGIT_FIRST_RE = /^\d/;

/**
 * Mint one ML-DSA-65 signing pair for a federation caller, in the exact format `federate()` reads
 * (base64 PKCS8 DER private, base64 SPKI DER public). `name` (default `'ogygia'`) names the env
 * lines, upper-cased, with `OGYGIA_` before a name that starts with a digit (a shell name cannot). It writes no file and keeps nothing: store the signing key in your secret
 * store, never in the repository.
 *
 * ```ts
 * import { mintKeys } from '@ogygia/federation/tools';
 * process.stdout.write(mintKeys('shell').env);
 * ```
 */
export function mintKeys(name?: string): MintedKeys {
	const raw = name || 'ogygia';
	const cleaned = raw.toUpperCase().replace(ENV_NAME_RE, '_').replace(ENV_TRIM_RE, '');
	let env_name = cleaned || 'OGYGIA';
	if (DIGIT_FIRST_RE.test(env_name)) env_name = `OGYGIA_${env_name}`;
	const { publicKey, privateKey } = generateKeyPairSync('ml-dsa-65');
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

/**
 * Probe a federated app's origin before writing `mount(peer)`, `peer.page()` or `peer.widget()`
 * code against it, or to check an exposed app: does its page endpoint verify signatures, and which
 * widgets does its catalog declare. It sends two unsigned GETs to the origin you name, nothing
 * else. Each waits at most `timeout` ms (default 10 s); a peer that does not answer in time is
 * `'unreachable'`, and a catalog whose body fails partway is none. A peer that cannot be reached,
 * or whose connection breaks off mid-answer, gives no answer rather than a rejection; aborting
 * `signal` rejects with its reason.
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
	return (await probe_peer(origin, options)).probe;
}

/**
 * The typed stubs for a peer's widget catalog, as a module's source: a `WidgetName` union, the
 * `WIDGET_NAMES` list and each widget's `WidgetProps`. Commit it, and compare it with a fresh one
 * in CI: a renamed or removed widget then fails the build, not a page in production. The header
 * names `origin` by its origin only (a URL that does not parse throws). A widget whose `props` is
 * not a list of strings is refused (`federation_catalog_invalid`).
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
	for (const n of names) {
		const props: unknown = widgets?.[n]?.props;
		if (props !== undefined && !is_names(props))
			throw new OgygiaError('federation_catalog_invalid', { widget: n });
	}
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
	return `// generated by widgetStubs() from @ogygia/federation/tools for ${new URL(origin).origin} — do not edit
export type WidgetName = ${union};
export const WIDGET_NAMES = ${JSON.stringify(names)} as const;
export interface WidgetProps {
${props_iface}
}
`;
}
