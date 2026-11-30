import type { EnvironmentOptions, Plugin } from 'vite';
import type { RegionsSeam } from '@ogygia/compiler/vite';
import { Dependencies } from './dependencies.ts';
import { Externals } from './externals.ts';
import type { Options } from './options.ts';
import { RegionGroups, SHARED_CHUNK, clean_id } from './regions.ts';

const SERVER_ENVIRONMENT = 'ssr';
/** The input Kit names its server entry (`output/server/index.js`): the module an adapter imports
 *  at server start, before any route's. */
const SERVER_ENTRY = 'index';
/** The chunk the framework and every dependency the server entry loads go in. */
export const SERVER_CHUNK = 'server';
/** The stem of the chunks of the dependencies only routes load, `deps-<n>`: one per set of roots
 *  that load them. */
const DEPS_CHUNK = 'deps';

/** The chunks the build names itself: none matches `REGISTRY_CHUNK_RE`, so no registry's group
 *  can share one's name (test/regions.test.ts). */
export const RESERVED_CHUNKS: readonly string[] = [SERVER_CHUNK, SHARED_CHUNK];

const NO_REGIONS: Pick<RegionsSeam, 'hosts'> = { hosts: () => new Map() };

/** A server output chunk, as far as the external report reads it. */
export interface OutputChunk {
	type: 'chunk' | 'asset';
	imports?: readonly string[];
	dynamicImports?: readonly string[];
}

/**
 * The shape of the server build: the options the SSR environment gets, the two chunk groups and
 * what decides each module's group, and the external report at the end of the build.
 */
export class ServerChunks {
	readonly #options: Options;
	#regions = new RegionGroups(NO_REGIONS);
	#dependencies: Dependencies | null = null;
	#eager: ReadonlySet<string> = new Set();
	#deps: ReadonlyMap<string, string> = new Map();
	#logged: ((line: string) => void) | null = null;

	constructor(options: Options) {
		this.#options = options;
	}

	/** The region table, from ogygia's build context. */
	attach(seam: Pick<RegionsSeam, 'hosts'>): void {
		this.#regions = new RegionGroups(seam);
	}

	/** The app's root: where its dependencies are read from. */
	root(root: string): void {
		this.#dependencies = new Dependencies(root);
	}

	/** The registries' groups. */
	get regions(): RegionGroups {
		return this.#regions;
	}

	/**
	 * Does the module `id` go in the framework chunk? A dependency that no region is built from, and
	 * that the server entry imports, through static imports only: the chunk runs at server start, so
	 * a module there runs no earlier than without jumpstart. A dependency only routes reach goes by
	 * {@link ServerChunks.deps}, and runs when the first of them loads.
	 */
	framework(id: string): boolean {
		const clean = clean_id(id);
		return this.#eager.has(clean) && this.#dependency(clean);
	}

	#dependency(clean: string): boolean {
		if (this.#dependencies === null || !this.#dependencies.has(clean)) return false;
		return !this.#regions.member(clean);
	}

	/** The chunk the module `id` goes in, when it is one of a registry's. */
	region(id: string): string | null {
		return this.#regions.group(clean_id(id));
	}

	/** Does the module `id` go in the chunk a registry shares with the rest of the app? */
	shared(id: string): boolean {
		return this.#regions.shared(clean_id(id));
	}

	/**
	 * The chunk the dependency `id` goes in when the server entry does not load it: one per set of
	 * load roots (entries and dynamically imported modules) that reach it, so the chunk runs only
	 * when each of its modules would. A dependency one root alone loads gets a chunk too, so a route
	 * that imports it before a shared one still runs it first. Null for every other module. The
	 * names count up from the set with the most roots, padded so they sort as numbers: a module's
	 * imports are loaded by at least its own roots, so a dependency's chunk is named, and built,
	 * before the chunks of the modules that import it. A module such a dependency imports that is
	 * not a dependency (a virtual module, app code) and that neither the server entry nor a region
	 * claims goes the same way, so a route that imports it alone never runs the dependency.
	 */
	deps(id: string): string | null {
		return this.#deps.get(clean_id(id)) ?? null;
	}

	/** Reads the built server graph (`ids`, `info` as Rolldown's `getModuleIds`, `getModuleInfo`),
	 *  with `entry` the id of the server entry, or null when the build has none (then no module goes
	 *  in the framework chunk). */
	graph(
		ids: Iterable<string>,
		info: (id: string) => {
			isEntry: boolean;
			importedIds: readonly string[];
			dynamicallyImportedIds?: readonly string[];
		} | null,
		entry: string | null
	): void {
		const graph = new Map<string, { entry: boolean; imports: readonly string[] }>();
		const roots = new Set<string>();
		for (const id of ids) {
			const m = info(id);
			if (!m) continue;
			graph.set(id, { entry: m.isEntry, imports: m.importedIds });
			if (m.isEntry) roots.add(id);
			for (const d of m.dynamicallyImportedIds ?? []) roots.add(d);
		}
		this.#regions.shape(graph, (id) => this.#dependency(clean_id(id)));
		const eager = entry === null ? new Set<string>() : ServerChunks.#closure(graph, [entry]);
		this.#eager = eager;
		const lazy = [...graph.keys()].filter((raw) => {
			const clean = clean_id(raw);
			return !eager.has(clean) && this.#dependency(clean);
		});
		const claimed = ServerChunks.#closure(
			graph,
			lazy,
			(clean) => eager.has(clean) || this.#regions.member(clean)
		);
		const loaders = new Map<string, string[]>();
		for (const root of [...roots].sort())
			for (const clean of ServerChunks.#closure(graph, [root]))
				if (claimed.has(clean)) {
					const by = loaders.get(clean);
					if (by) by.push(root);
					else loaders.set(clean, [root]);
				}
		const sets = new Map<string, number>();
		for (const by of loaders.values()) sets.set(by.join('\n'), by.length);
		const order = [...sets].sort(([a, m], [b, n]) => n - m || Number(a > b) - Number(a < b));
		const width = String(order.length).length;
		const names = new Map(
			order.map(([key], i) => [key, `${DEPS_CHUNK}-${String(i + 1).padStart(width, '0')}`])
		);
		const deps = new Map<string, string>();
		for (const [clean, by] of loaders) deps.set(clean, names.get(by.join('\n'))!);
		this.#deps = deps;
	}

	static #closure(
		graph: ReadonlyMap<string, { imports: readonly string[] }>,
		seeds: readonly string[],
		skip: (clean: string) => boolean = () => false
	): Set<string> {
		const seen = new Set<string>();
		const stack = [...seeds];
		while (stack.length > 0) {
			const raw = stack.pop()!;
			const clean = clean_id(raw);
			if (seen.has(clean) || skip(clean)) continue;
			seen.add(clean);
			for (const next of graph.get(raw)?.imports ?? []) stack.push(next);
		}
		return seen;
	}

	/** What the SSR environment of a build gets. */
	environment(): EnvironmentOptions {
		return {
			resolve: { noExternal: true, external: [...this.#options.external] },
			build: {
				rolldownOptions: {
					output: {
						codeSplitting: {
							groups: [
								{ name: SERVER_CHUNK, test: (id) => this.framework(id), priority: 3 },
								{ name: (id) => this.deps(id), priority: 3 },
								{ name: SHARED_CHUNK, test: (id) => this.shared(id), priority: 2 },
								{ name: (id) => this.region(id), priority: 1 }
							]
						}
					}
				}
			}
		};
	}

	/** The externals the server output `bundle` kept, with `config` the environment's own
	 *  `resolve.external`. */
	externals(bundle: Record<string, OutputChunk>, config: true | readonly string[]): Externals {
		const externals = new Externals(this.#options.external, config === true ? [] : config);
		for (const chunk of Object.values(bundle)) {
			if (chunk.type !== 'chunk') continue;
			for (const spec of [...(chunk.imports ?? []), ...(chunk.dynamicImports ?? [])])
				if (!(spec in bundle)) externals.add(spec);
		}
		return externals;
	}

	/** The Vite plugin: build only, the SSR environment only. */
	plugin(): Plugin {
		const environment = (name: string, command: string) =>
			name === SERVER_ENVIRONMENT && command === 'build' ? this.environment() : undefined;
		const resolved = (root: string, info: (line: string) => void) => {
			this.root(root);
			this.#logged = info;
		};
		let entry: string | null = null;
		const reset = (id: string | null) => {
			this.#regions.reset();
			entry = id;
		};
		const graph = (ids: Iterable<string>, info: Parameters<ServerChunks['graph']>[1]) =>
			this.graph(ids, info, entry);
		const report = (bundle: Record<string, OutputChunk>, config: true | readonly string[]) =>
			this.#logged?.(this.externals(bundle, config).report());
		return {
			name: '@ogygia/jumpstart:server',
			apply: 'build',
			configEnvironment: (name, _config, env) => environment(name, env.command),
			configResolved: (config) => resolved(config.root, (line) => config.logger.info(line)),
			async buildStart(options) {
				if (this.environment.name !== SERVER_ENVIRONMENT) return;
				const input = Array.isArray(options.input) ? undefined : options.input[SERVER_ENTRY];
				reset(input === undefined ? null : ((await this.resolve(input))?.id ?? null));
			},
			buildEnd() {
				if (this.environment.name === SERVER_ENVIRONMENT)
					graph(this.getModuleIds(), (id) => this.getModuleInfo(id));
			},
			generateBundle(_output, bundle) {
				if (this.environment.name === SERVER_ENVIRONMENT)
					report(bundle, this.environment.config.resolve.external);
			}
		};
	}
}
