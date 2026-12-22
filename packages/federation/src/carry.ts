/**
 * A HOP IS A CARRIER. The peer declares the varies it reads (`federate({ vary })`), the shell lists
 * the varies it carries to each peer (`peers: { cms: { vary } }`), and a hop carries, signed:
 *
 * - who the visitor is: core's visitor of the shell's request, and core's browser id (`vid`);
 * - `vary`: each declared vary whose owner recomputes it for the shell's request and whose carrier
 *   crosses a hop, with its value.
 *
 * The claims are built unobserved (nothing lands in the shell's read set), from the declaration
 * and the visitor alone, so they never depend on what the shell read before the mount. The peer's
 * owners recompute the carried varies from the hop (core's visitor of a forward is the claims), and
 * its document reports what its render read (`FragmentDocument.reads`), which the shell notes into
 * its own read set.
 */
import { say } from '@ogygia/machine';
import type { ServerApp } from '@ogygia/core/plugin';
import { warn } from './messages.ts';
import type { Claims } from './wire.ts';

/** A vary as a declaration names it: its name, or anything that carries one (a flags member). */
export type VaryRef = string | { readonly vary: string };

/** The names of a declaration, in order, each once. */
export function vary_names(refs: readonly VaryRef[] | undefined): readonly string[] {
	if (refs === undefined) return [];
	return [...new Set(refs.map((r) => (typeof r === 'string' ? r : r.vary)))];
}

/** The claims a hop to a peer that reads `vary` signs: the visitor, the browser id, and the carried
 *  varies' values. Undefined without the federation plugin started (no app to ask). */
export async function hop_claims(
	app: ServerApp | null,
	request: Request | undefined,
	vary: readonly string[]
): Promise<Claims | undefined> {
	if (app === null || request === undefined) return undefined;
	const { visitor, vid } = app.unobserved(() => ({
		visitor: app.visitor(request),
		vid: app.browserId(request)
	}));
	const carried: Record<string, string> = {};
	for (const name of vary) {
		const { value, carrier } = await app.recompute(request, name);
		if (value !== undefined && carrier?.hop === true) carried[name] = value;
	}
	const claims: Claims = { ...visitor };
	delete claims.vary;
	if (vid !== undefined) claims.vid = vid;
	else delete claims.vid;
	if (Object.keys(carried).length > 0) claims.vary = carried;
	if (Object.keys(claims).length === 0) return undefined;
	return claims;
}

/** The varies a hop carried, by name (`claims.vary`). */
export function carried_of(claims: Claims | undefined): Readonly<Record<string, string>> {
	const vary = claims?.vary;
	return vary !== null && typeof vary === 'object' ? (vary as Record<string, string>) : {};
}

/** The fragment's reads as the shell keeps them: a vary the shell carried with the value it
 *  carried keeps it (keyed); any other is per visitor (null). */
export function reads_back(
	reads: Readonly<Record<string, string | null>> | undefined,
	carried: Readonly<Record<string, string>>
): Map<string, string | null> {
	const out = new Map<string, string | null>();
	for (const [name, value] of Object.entries(reads ?? {}))
		out.set(name, value !== null && carried[name] === value ? value : null);
	return out;
}

/** Core's own owners, whose varies no declaration carries (a cookie, a header, the visitor, the
 *  browser id): a fragment that reads one is per visitor, and no warning names it. */
const CORE_PREFIXES = ['cookie:', 'header:', 'visitor:', 'browser:'] as const;

const undeclared = say();

/** Notes a fragment's reads into the shell's read set for `request`: so the shell page's varies
 *  are exactly the ones the fragment used. In dev, a vary the shell did not carry is said once per
 *  peer and vary (`federation_read_undeclared`). */
export function note_reads(
	app: ServerApp | null,
	request: Request | undefined,
	peer: string,
	reads: ReadonlyMap<string, string | null>,
	carried: Readonly<Record<string, string>>
): void {
	if (app === null || request === undefined) return;
	for (const [name, value] of reads) {
		if (value === null) app.vary(request, name);
		else app.vary(request, name, value);
		if (
			import.meta.env?.DEV &&
			!(name in carried) &&
			!CORE_PREFIXES.some((prefix) => name.startsWith(prefix))
		)
			undeclared.once(`${peer}\n${name}`, () =>
				warn('federation_read_undeclared', { peer, vary: name })
			);
	}
}

/** The read set of a forwarded render as its document reports it: every vary it read (keyed: its
 *  value; per visitor: null), the forward's own first, then the rest of what its request read. */
export function reads_of(app: ServerApp, ...requests: Request[]): Record<string, string | null> {
	const out: Record<string, string | null> = {};
	for (const request of requests)
		for (const [name, value] of app.reads(request).varies) if (!(name in out)) out[name] = value;
	return out;
}
