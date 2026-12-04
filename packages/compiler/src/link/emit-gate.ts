import fs from 'node:fs';
import path from 'node:path';
import { line, SKIPPED_LISTED } from '../messages.ts';
import { host_key, strip_id } from '../program.ts';
import { by_code_unit } from './location-map.ts';
import type { RuntimeMarks } from './runtime-entry.ts';

export const SERVER_HANDOFF = 'og-server-handoff.json';

/** `<outDir>/og-server-handoff.json`: written by the server leg, read by the client leg. */
export function server_handoff_path(out_dir: string): string {
	return path.join(out_dir, SERVER_HANDOFF);
}

/** A server-only region and the component file it renders (`Compiler.server_island_css_roots`). */
export interface ServerRegionRoot {
	iid: string;
	abs: string;
}

/**
 * What the server leg used, for the client leg, which may be another plugin instance (Kit 2 loads
 * the config once per leg). A file between ogygia's own legs, under Kit's `outDir` beside the server
 * bundle that already holds the key; never shipped. `hosts`: the server bundle's transformed modules
 * (the emit gate). `build_key`: the signing key the server bundle baked, for the client bundle's
 * secret check (link/build-output.ts `refuse_client_secrets`). `server_regions`: its FINAL
 * server-only regions, a library host it reached late included: the client leg builds each one's
 * styles from this list, since in Kit 2 its own program never sees a host only the server bundle
 * imports (test/server-region-late.test.ts). `word`: the feature word the server bundle was made
 * with (`ogygia:server/runtime-flags`), null when it never loaded; what the server's code for each
 * feature is checked against (apps/palaestra/e2e/server-size.ts, the leak gate).
 */
export interface ServerHandoff {
	readonly hosts: Set<string>;
	readonly build_key: string;
	readonly server_regions: ServerRegionRoot[];
	readonly runtime: HandedRuntime | null;
	readonly word: number | null;
}

/** The runtime the server leg named in the pages it renders, made once its bundle was complete: the
 *  client leg ships exactly these features under this name (test/runtime-marks-reached.test.ts). */
export interface HandedRuntime {
	readonly marks: RuntimeMarks;
	readonly feature_hash: string;
}

/** The handoff file's text. */
export function server_handoff_json(
	hosts: readonly string[],
	build_key: string,
	server_regions: readonly ServerRegionRoot[],
	runtime: HandedRuntime | null = null,
	word: number | null = null
): string {
	return JSON.stringify({ hosts, build_key, server_regions, runtime, word });
}

/** The handoff file's contents. A malformed field reads as empty: nothing gated, no region named,
 *  never a throw. */
export function parse_server_handoff(json: string): ServerHandoff {
	const o = JSON.parse(json) as {
		hosts?: unknown;
		build_key?: unknown;
		server_regions?: unknown;
		runtime?: { marks?: unknown; feature_hash?: unknown } | null;
		word?: unknown;
	} | null;
	const hosts = Array.isArray(o?.hosts) ? o.hosts.filter((x) => typeof x === 'string') : [];
	const regions: unknown[] = Array.isArray(o?.server_regions) ? o.server_regions : [];
	const rt = o?.runtime;
	const runtime: HandedRuntime | null =
		rt &&
		typeof rt === 'object' &&
		rt.marks &&
		typeof rt.marks === 'object' &&
		typeof rt.feature_hash === 'string'
			? { marks: rt.marks as RuntimeMarks, feature_hash: rt.feature_hash }
			: null;
	return {
		runtime,
		hosts: new Set(hosts),
		build_key: typeof o?.build_key === 'string' ? o.build_key : '',
		server_regions: regions.filter(
			(r): r is ServerRegionRoot =>
				!!r &&
				typeof r === 'object' &&
				typeof (r as ServerRegionRoot).iid === 'string' &&
				typeof (r as ServerRegionRoot).abs === 'string'
		),
		word: typeof o?.word === 'number' ? o.word : null
	};
}

/** The server leg's handoff under `out_dir`, or null when there is none (a standalone or
 *  client-only build). */
export function read_server_handoff(out_dir: string): ServerHandoff | null {
	try {
		return parse_server_handoff(fs.readFileSync(server_handoff_path(out_dir), 'utf8'));
		// oxlint-disable-next-line ogygia/no-silent-failures -- no server leg ran before this one (or it died mid-write: emit everything)
	} catch {
		return null;
	}
}

/**
 * Should an island whose host modules are `hosts` get a client chunk? Yes when ANY of them is in
 * `loaded`: a region id is its component and wake, not its host, so one island can have many hosts
 * and ships when any route renders one of them. `loaded` is the server leg's transformed-module set
 * (`host_key`-normalised), or `null` when there is no handoff. An island with no recorded host (a
 * library island registered through a bridge) is always emitted.
 *
 * The prescan registers every marked import under `src/`, but a host nothing imports (a second
 * route tree, a retired component) is no island the app serves, and its imports would enter a
 * client build whose server pass never analysed them (a `.remote.ts` there fails Kit's remote
 * metadata check). Kit builds the server bundle first; its transform pass is the ground truth for
 * reachability.
 */
export function island_host_loaded(
	hosts: readonly string[],
	loaded: Set<string> | null | undefined
): boolean {
	if (!loaded) return true;
	if (!hosts.length) return true;
	for (const host of hosts) if (loaded.has(host_key(host))) return true;
	return false;
}

/** An island the emit gate left out, root-relative: its component, its region id (one component
 *  can be two islands, one per wake), and every host, none of which the server bundle contains. */
export interface SkippedIsland {
	island: string;
	region: string;
	hosts: string[];
}

/** The skipped islands as the report names them: each path root-relative with `/`, its query
 *  dropped, hosts sorted, rows sorted by island then region. */
export function skipped_islands(root: string, rows: readonly SkippedIsland[]): SkippedIsland[] {
	const out: SkippedIsland[] = [];
	for (const r of rows) {
		const hosts: string[] = [];
		for (const h of r.hosts) hosts.push(root_relative(root, h));
		out.push({
			island: root_relative(root, r.island),
			region: r.region,
			hosts: hosts.sort(by_code_unit)
		});
	}
	return out.sort(by_island_then_region);
}

function root_relative(root: string, file: string): string {
	return path.relative(root, strip_id(file)).split(path.sep).join('/');
}

function by_island_then_region(a: SkippedIsland, b: SkippedIsland): number {
	return by_code_unit(a.island, b.island) || by_code_unit(a.region, b.region);
}

/** The `island_chunks_not_emitted` report: the count, then each island (up to the cap) with its
 *  region and what must render for it to ship, then how many more were left out. */
export function skipped_islands_report(skipped: readonly SkippedIsland[]): string {
	const lines = [line('island_chunks_not_emitted', { count: skipped.length })];
	for (const s of skipped.slice(0, SKIPPED_LISTED)) {
		const must = s.hosts.length === 1 ? s.hosts[0] : `one of ${s.hosts.join(', ')}`;
		lines.push(`  ${s.island} (region ${s.region}): a route must render ${must} for it to ship`);
	}
	if (skipped.length > SKIPPED_LISTED) lines.push(`  +${skipped.length - SKIPPED_LISTED} more`);
	return lines.join('\n');
}
