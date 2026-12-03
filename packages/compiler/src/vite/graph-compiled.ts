import { clock, scope, STALE, type Fresh, type Scope, type Stale } from '@ogygia/machine';
import { warn } from '../messages.ts';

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

type BundlerStage = 'unbegun' | 'loading' | 'compiled';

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
 * once none of its waits has moved for `quiet` ms, it gives up on every module it still waits for,
 * warns `server_wait_gave_up` naming them, and comes back to one only if the bundler moves it on.
 */
export async function graph_compiled(
	graph: CompiledGraph,
	skip: (id: string) => boolean,
	quiet = 30_000
): Promise<void> {
	const owner = scope();
	const waits = new QuietGraph(graph, owner, quiet);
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
				load_unless_external(graph, id, importer ?? named.get(id))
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
	id: string,
	importer: string | undefined
): Promise<'external' | 'loaded'> {
	// @why Rolldown's module info is the same for an external and a module still loading, its this.load never settles for an external, and a resolveId may call an id external only for an importer (test: test/graph-compiled.test.ts › a waiting module builds with an external that resolveId marks only for an importer, once the bundler has listed it (#2167 re-resolved it with no importer and waited forever))
	if ((await graph.resolve(id, importer))?.external) return 'external';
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
	readonly #quiet: number;
	#stall: Scope;
	readonly #open = new Set<string>();
	readonly #unbegun = new Map<string, (info: ModuleInfo) => void>();
	#moved = 0;
	#poll: (() => void) | null = null;

	constructor(graph: CompiledGraph, owner: Scope, quiet: number) {
		this.#graph = graph;
		this.#owner = owner;
		this.#quiet = quiet;
		this.#stall = owner.child();
	}

	begun(id: string): Promise<ModuleInfo | Stale> {
		const now = this.#graph.getModuleInfo(id);
		if (now !== null) {
			this.#moved = clock.mono();
			return Promise.resolve(now);
		}
		// @why Rolldown lists an import only once its own load begins, after the importer's moduleParsed hooks, and has no hook at that moment (test: test/graph-compiled.test.ts › a waiting module waits for the imports of a module the bundler has parsed but whose imports it has not yet started (#2192: on CI the feature word read only main.js))
		return this.settled(id, new Promise<ModuleInfo>((found) => this.#unbegun.set(id, found)));
	}

	async settled<T>(id: string, work: Promise<T>): Promise<Fresh<Awaited<T>> | Stale> {
		if (this.#open.size === 0) {
			this.#moved = clock.mono();
			this.#poll = this.#owner.every(() => this.#tick(), POLL_MS);
		}
		this.#open.add(id);
		const answer = await this.#stall.task(() => work);
		this.#moved = clock.mono();
		this.#open.delete(id);
		if (this.#open.size === 0) this.#poll?.();
		return answer;
	}

	#tick(): void {
		for (const [id, found] of this.#unbegun) {
			const info = this.#graph.getModuleInfo(id);
			if (info === null) continue;
			this.#unbegun.delete(id);
			found(info);
		}
		// @why a module whose moduleParsed hook throws names imports Rolldown never begins, a plugin that this.load()s a waiting module from its transform waits on the wait, and Rolldown ends the build only after this load hook settles (test: test/graph-compiled.test.ts › a waiting module that another plugin loads from its own transform ends the build with a coded warning that names the module, instead of waiting forever (#2366))
		if (clock.mono() - this.#moved < this.#quiet) return;
		const modules = [...this.#open].map((id) => id.replace('\0', '')).join(', ');
		this.#unbegun.clear();
		this.#stall.close();
		this.#stall = this.#owner.child();
		warn('server_wait_gave_up', { modules, seconds: Math.round(this.#quiet / 1000) });
	}
}
