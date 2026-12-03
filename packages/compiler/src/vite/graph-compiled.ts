import { clock, scope, STALE, type Fresh, type Scope, type Stale } from '@ogygia/machine';
import { OgygiaError, warn } from '../messages.ts';

/** The part of a bundler's plugin context the wait reads (Rolldown's, Vite's build). */
export interface CompiledGraph {
	getModuleIds(): Iterable<string>;
	getModuleInfo(id: string): ModuleInfo | null;
	resolve(source: string, importer?: string): Promise<{ external?: unknown } | null>;
	load(options: { id: string; resolveDependencies: boolean }): Promise<unknown>;
}

interface ModuleInfo {
	code: string | null;
	importedIds: readonly string[];
	dynamicallyImportedIds: readonly string[];
}

/** How long the wait goes with none of its waits settling: `quiet` for a module the bundler has
 *  not begun (and to say it is still waiting for one it is loading), `patience` before it gives up
 *  on one the bundler is loading. */
export interface WaitLimits {
	quiet: number;
	patience: number;
}

export const WAIT_LIMITS: WaitLimits = { quiet: 30_000, patience: 600_000 };

/** One build's record of its waits: the modules ogygia's own resolveId marked external, and the
 *  modules a wait has named already, so each is named once per build however many waits meet it. */
export class BuildWaits {
	readonly #own_external = new Set<string>();
	readonly #said = new Set<string>();

	/** Notes that ogygia's own resolveId answered `id` as external. */
	own_external(id: string): void {
		this.#own_external.add(id);
	}

	/** Whether ogygia's own resolveId answered `id` as external. */
	is_own_external(id: string): boolean {
		return this.#own_external.has(id);
	}

	/** Warns `code` for the modules in `ids` not yet named under it in this build. */
	say(code: 'server_wait_slow' | 'server_wait_gave_up', ids: Iterable<string>, ms: number): void {
		const fresh = [...ids].filter((id) => !this.#said.has(`${code} ${id}`));
		if (fresh.length === 0) return;
		for (const id of fresh) this.#said.add(`${code} ${id}`);
		const modules = fresh.map((id) => id.replace('\0', '')).join(', ');
		warn(code, { modules, waited: ms < 1000 ? `${Math.round(ms)} ms` : `${Math.round(ms / 1000)} s` });
	}
}

type BundlerStage = 'unbegun' | 'loading' | 'compiled';
type WaitKind = 'unbegun' | 'loading';

const POLL_MS = 20;

function stage_of(graph: CompiledGraph, id: string): BundlerStage {
	const info = graph.getModuleInfo(id);
	if (info === null) return 'unbegun';
	return info.code === null ? 'loading' : 'compiled';
}

/**
 * Resolves once the bundler has compiled every module of the bundle, dynamic imports and their
 * imports included, but the ones `skip` names (the modules that wait here themselves). It never
 * starts a module's load: it waits on a module only once the bundler has begun it. It never hangs:
 * once none of its waits has settled for `limits.quiet` ms, it gives up on the modules the bundler
 * has not begun and says which ones it is still loading; after `limits.patience` ms it gives up on
 * those too. It names what it gave up on (`server_wait_gave_up`), once per build through `build`,
 * and comes back to a module only if the bundler moves it on.
 */
export async function graph_compiled(
	graph: CompiledGraph,
	skip: (id: string) => boolean,
	limits: WaitLimits = WAIT_LIMITS,
	build: BuildWaits = new BuildWaits()
): Promise<void> {
	const owner = scope();
	const waits = new QuietGraph(graph, owner, limits, build);
	const seen = new Set<string>();
	const gave_up = new Map<string, BundlerStage>();
	let named: ReadonlyMap<string, string> | null = null;
	const walk = async (id: string, importer: string | undefined): Promise<void> => {
		if (seen.has(id) || skip(id)) return;
		seen.add(id);
		const info = await waits.begun(id);
		if (info === STALE) {
			gave_up.set(id, 'unbegun');
			return;
		}
		if (info.code === null) {
			named ??= importer_of_each_import(graph);
			const loaded = await waits.settled(
				id,
				'loading',
				load_unless_external(graph, build, id, importer ?? named.get(id))
			);
			if (loaded === STALE) {
				gave_up.set(id, 'loading');
				return;
			}
			if (loaded === 'external') return;
		}
		const done = graph.getModuleInfo(id);
		if (done === null) return;
		await Promise.all(
			[...done.importedIds, ...done.dynamicallyImportedIds].map((m) => walk(m, id))
		);
	};
	try {
		for (;;) {
			named = null;
			const next = [...graph.getModuleIds()].filter((id) => !seen.has(id) && !skip(id));
			for (const [id, stage] of gave_up) {
				if (stage_of(graph, id) === stage) continue;
				gave_up.delete(id);
				seen.delete(id);
				next.push(id);
			}
			if (next.length === 0) return;
			await Promise.all(next.map((id) => walk(id, undefined)));
		}
	} finally {
		owner.close();
	}
}

async function load_unless_external(
	graph: CompiledGraph,
	build: BuildWaits,
	id: string,
	importer: string | undefined
): Promise<'external' | 'loaded'> {
	// @why Rolldown's module info is the same for an external and a module still loading, its this.load never settles for an external, and a resolveId may call an id external only for an importer (test: test/graph-compiled.test.ts › a waiting module builds with an external that resolveId marks only for an importer, once the bundler has listed it (#2167 re-resolved it with no importer and waited forever))
	if ((await graph.resolve(id, importer))?.external) return 'external';
	// @why the wait's this.resolve skips ogygia's own resolveId, so an external only ogygia answers reads as a module to load, and its load never settles (test: test/graph-compiled.test.ts › a module ogygia's own resolveId marked external stops the wait at once with server_wait_own_external)
	if (build.is_own_external(id)) throw new OgygiaError('server_wait_own_external', { module: id });
	await graph.load({ id, resolveDependencies: true });
	return 'loaded';
}

function importer_of_each_import(graph: CompiledGraph): ReadonlyMap<string, string> {
	const named = new Map<string, string>();
	for (const id of graph.getModuleIds()) {
		const info = graph.getModuleInfo(id);
		if (info === null) continue;
		for (const m of info.importedIds) if (!named.has(m)) named.set(m, id);
		for (const m of info.dynamicallyImportedIds) if (!named.has(m)) named.set(m, id);
	}
	return named;
}

class QuietGraph {
	readonly #graph: CompiledGraph;
	readonly #owner: Scope;
	readonly #limits: WaitLimits;
	readonly #build: BuildWaits;
	readonly #stalls: Record<WaitKind, Scope>;
	readonly #open = new Map<string, WaitKind>();
	readonly #unbegun = new Map<string, (info: ModuleInfo) => void>();
	#moved = 0;
	#poll: (() => void) | null = null;

	constructor(graph: CompiledGraph, owner: Scope, limits: WaitLimits, build: BuildWaits) {
		this.#graph = graph;
		this.#owner = owner;
		this.#limits = limits;
		this.#build = build;
		this.#stalls = { unbegun: owner.child(), loading: owner.child() };
	}

	begun(id: string): Promise<ModuleInfo | Stale> {
		const now = this.#graph.getModuleInfo(id);
		if (now !== null) {
			this.#moved = clock.mono();
			return Promise.resolve(now);
		}
		// @why Rolldown lists an import only once its own load begins, after the importer's moduleParsed hooks, and has no hook at that moment (test: test/graph-compiled.test.ts › a waiting module waits for the imports of a module the bundler has parsed but whose imports it has not yet started (#2192: on CI the feature word read only main.js))
		const found = new Promise<ModuleInfo>((settle) => this.#unbegun.set(id, settle));
		return this.settled(id, 'unbegun', found);
	}

	async settled<T>(
		id: string,
		kind: WaitKind,
		work: Promise<T>
	): Promise<Fresh<Awaited<T>> | Stale> {
		if (this.#open.size === 0) {
			this.#moved = clock.mono();
			this.#poll = this.#owner.every(() => this.#tick(), POLL_MS);
		}
		this.#open.set(id, kind);
		const answer = await this.#stalls[kind].task(() =>
			work.then((value) => {
				this.#moved = clock.mono();
				return value;
			})
		);
		this.#open.delete(id);
		if (this.#open.size === 0) this.#poll?.();
		return answer;
	}

	#tick(): void {
		for (const [id, found] of this.#unbegun) {
			const info = this.#graph.getModuleInfo(id);
			if (info === null) continue;
			this.#unbegun.delete(id);
			this.#open.delete(id);
			this.#moved = clock.mono();
			found(info);
		}
		const still = clock.mono() - this.#moved;
		if (still < this.#limits.quiet) return;
		// @why a module whose moduleParsed hook throws names imports Rolldown never begins, and Rolldown ends the build only after this load hook settles (test: test/graph-compiled.test.ts › a waiting module that gives up on a module the bundler never begins says so with a code that names it)
		this.#give_up('unbegun', still);
		this.#build.say('server_wait_slow', this.#of('loading'), still);
		// @why a plugin that this.load()s a waiting module from its transform waits on the wait, and a single big transform on a cold runner can take longer than the short limit (test: test/graph-compiled.test.ts › a load that never settles (each side waiting on the other) still ends, at the long limit, with server_wait_gave_up naming it)
		if (still >= this.#limits.patience) this.#give_up('loading', still);
	}

	#of(kind: WaitKind): string[] {
		return [...this.#open].filter(([, k]) => k === kind).map(([id]) => id);
	}

	#give_up(kind: WaitKind, still: number): void {
		const ids = this.#of(kind);
		if (ids.length === 0) return;
		if (kind === 'unbegun') this.#unbegun.clear();
		this.#stalls[kind].close();
		this.#stalls[kind] = this.#owner.child();
		this.#build.say('server_wait_gave_up', ids, still);
	}
}
