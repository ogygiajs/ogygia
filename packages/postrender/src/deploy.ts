/**
 * The deploy check (§14.1, DeployThaw): when a process reads a build marker of another build, it
 * snapshots that build's leaves for `warm`, evicts them at origin, moves the edges (the old build's
 * purges now, at `settledMs` and after the deploy drain; on KV edges the build pointer, and the sweep
 * of the old build's nodes after the drain), and then moves the marker. A first deploy, with no build
 * before it, moves the edges too: it has a pointer to write. One check per build per
 * process, shared by the first request and federation's `lastBuild`; a failed check is tried again
 * once `DEPLOY_RETRY_MS` has passed, and answers the build this process first read, so a write that
 * landed and then failed still answers the build before (#2853), and it writes only while the marker
 * holds what it read, or nothing (#2855).
 *
 * "Once a deploy's check moved the marker, `warm` finds the build before's leaves in the snapshot,
 * and the drain purge reaches every copy an old instance stored while it drained."
 *
 * @packageDocumentation
 */
import { flights, STALE, type Stale } from '@ogygia/machine';
import { bug } from 'anumana/code';
import type { MetaStore, Resource } from './types.ts';
import { build8 } from './tags.ts';

/** The build marker's key in the backend's `meta` side (NUL-prefixed: no resource collides). */
export const MARKER_KEY = '\0og:build';
/** The marker records a fact (the last build the store saw), not a page: ten years, so a deploy a
 *  month after the last still finds it. */
export const MARKER_TTL_SEC: number = 10 * 365 * 24 * 3600;
/** A failed check is tried again by a request once this has passed (the docs: "at least 30
 *  seconds after the last try"). */
export const DEPLOY_RETRY_MS = 30_000;
/** How long a snapshot is kept: a warm reads it after the deploy, within days. */
export const SNAPSHOT_TTL_SEC: number = 7 * 24 * 3600;

/** The marker, as kept: this build, the one before it, and the source hashes per vary. */
export interface Marker {
	readonly build: string;
	readonly previous: string | null;
	readonly sources: Readonly<Record<string, string>>;
}

/** One leaf of a snapshot: the resource it answers, hottest first. */
export type SnapshotLeaf = Resource;

/** The snapshot chunk `n` of a build (`\0og:prev:<build8>:<n>`). */
export const snapshot_key = (build: string, n: number): string => `\0og:prev:${build8(build)}:${n}`;
/** The leaves a build's processes wrote, merged as they write (`\0og:ids:<build8>`). */
export const written_key = (build: string): string => `\0og:ids:${build8(build)}`;

export function read_marker(raw: string | null): Marker | null {
	if (raw === null) return null;
	try {
		const m = JSON.parse(raw) as Marker;
		return typeof m?.build === 'string' ? m : null;
		// oxlint-disable-next-line ogygia/no-silent-failures -- a marker that does not parse is no marker: the check writes this build's over it
	} catch {
		return null;
	}
}

export interface DeployOptions {
	readonly meta: MetaStore;
	/** The leaves of `build` the backend still holds, hottest first, at most `max`. */
	readonly leaves: (build: string) => Promise<readonly SnapshotLeaf[]>;
	readonly max_value_bytes: number;
	/** Evicts every leaf of `build` at origin; throws when it failed after its retries. */
	readonly evict: (build: string) => Promise<void>;
	/** Queues what moving the edges from `previous` (undefined: none) to `build` sends (§14.1 steps
	 *  3 and 4): `previous`'s purges, and on KV edges the pointer and `previous`'s sweep. */
	readonly moving: (build: string, previous: string | undefined) => void;
}

export interface Deploy {
	/** The build the store saw before `build`, or undefined: once per build per process. Throws
	 *  when the store could not answer. */
	check(build: string): Promise<string | undefined>;
	/** The snapshot of `build`'s leaves (empty when none was written). */
	snapshot(build: string): Promise<readonly SnapshotLeaf[]>;
}

async function planted_marker(
	meta: MetaStore,
	build: string,
	seen: string | undefined
): Promise<void> {
	const marker: Marker = { build, previous: seen ?? null, sources: {} };
	await meta.put(MARKER_KEY, JSON.stringify(marker), { ttl: MARKER_TTL_SEC });
}

type Checked = { seen: string | undefined } | { failed: unknown };

type DeployChecks = {
	readonly get: (build: string) => Promise<Checked | typeof STALE>;
};

export function deploy(o: DeployOptions): Deploy {
	const first_read_by_build = new Map<string, { seen: string | undefined }>();
	const checks: DeployChecks = flights({
		name: 'postrender deploy check',
		keep: (checked) =>
			(bug('retry_early') && 'failed' in checked && 1) ||
			('failed' in checked ? DEPLOY_RETRY_MS : Infinity),
		run: async (build: string): Promise<Checked> => {
			try {
				return { seen: await run_check(build) };
			} catch (failed) {
				return { failed };
			}
		}
	});

	async function run_check(build: string): Promise<string | undefined> {
		const holds = read_marker(await o.meta.get(MARKER_KEY))?.build;
		let first = bug('put_lands_lost') ? undefined : first_read_by_build.get(build);
		if (first === undefined) first_read_by_build.set(build, (first = { seen: holds }));
		const { seen } = first;
		if (
			(bug('empty_kept') && holds === undefined) ||
			seen === build ||
			(!bug('writes_over_newer') && holds !== undefined && holds !== seen)
		)
			return seen;
		if (bug('marker_before_evict')) await planted_marker(o.meta, build, seen);
		if (seen !== undefined) {
			await write_snapshot(seen);
			await o.evict(seen);
		}
		o.moving(build, seen);
		const marker: Marker = { build, previous: seen ?? null, sources: {} };
		if (!bug('marker_before_evict'))
			await o.meta.put(MARKER_KEY, JSON.stringify(marker), { ttl: MARKER_TTL_SEC });
		return seen;
	}

	async function write_snapshot(build: string): Promise<void> {
		if ((await o.meta.get(snapshot_key(build, 0))) !== null) return;
		const leaves = await o.leaves(build);
		const chunks: SnapshotLeaf[][] = [[]];
		let bytes = 2;
		for (const leaf of leaves) {
			const size = JSON.stringify(leaf).length + 1;
			if (bytes + size > o.max_value_bytes && chunks.at(-1)!.length > 0) {
				chunks.push([]);
				bytes = 2;
			}
			chunks.at(-1)!.push(leaf);
			bytes += size;
		}
		for (let n = 0; n < chunks.length; n++)
			await o.meta.put(snapshot_key(build, n), JSON.stringify(chunks[n]), {
				ttl: SNAPSHOT_TTL_SEC
			});
	}

	return {
		async check(build) {
			const checked: Checked | Stale = await checks.get(build);
			if (checked === STALE) return undefined;
			if ('failed' in checked) throw checked.failed;
			return checked.seen;
		},
		async snapshot(build) {
			const out: SnapshotLeaf[] = [];
			for (let n = 0; ; n++) {
				const raw = await o.meta.get(snapshot_key(build, n));
				if (raw === null) return out;
				out.push(...(JSON.parse(raw) as SnapshotLeaf[]));
			}
		}
	};
}
