import type { EnvironmentOptions, Logger, Plugin } from 'vite';
import type { RegionsSeam } from '@ogygia/compiler/vite';
import { Dependencies } from './dependencies.ts';
import { Externals } from './externals.ts';
import { line } from './messages.ts';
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
const BESIDE_HINT_RE = /import\.meta|__dirname|__filename/;
const BESIDE_RE =
	/new\s+URL\(\s*(['"`])(?![a-zA-Z][\w+.-]*:|\/)[^'"`]+\1\s*,\s*import\.meta\.url\s*\)|(?:join|resolve)\(\s*(?:__dirname|__filename|import\.meta\.dirname|import\.meta\.filename)\s*,\s*['"`]|(?:__dirname|__filename|import\.meta\.dirname|import\.meta\.filename)\s*\+\s*['"`]/;
const QUIET_RE =
	/\s*(?:export\s*(?:\*(?:\s*as\s+[\w$]+)?|\{[^}]*\})\s*from\s*(?:'[^']*'|"[^"]*")|import\s*(?:'[^']*'|"[^"]*")|\/\/[^\n]*|\/\*(?:[^*]|\*(?!\/))*\*\/|;)/y;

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
	#start: ReadonlySet<string> = new Set();
	#beside: ReadonlySet<string> = new Set();
	#deps: ReadonlyMap<string, string> = new Map();
	#logged: Pick<Logger, 'info' | 'warn'> | null = null;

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
	 * {@link ServerChunks.deps}, and runs when the first of them loads. A module that only imports
	 * and re-exports, whose imports all run at start, goes here too: it runs no code of its own.
	 */
	framework(id: string): boolean {
		const clean = clean_id(id);
		return (this.#eager.has(clean) && this.#dependency(clean)) || this.#start.has(clean);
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
	 * claims goes the same way, so a route that imports it alone never runs the dependency. A module
	 * that only imports and re-exports goes in the chunk all its imports share, so no chunk is empty.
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
			code?: string | null;
		} | null,
		entry: string | null
	): void {
		const graph = new Map<string, { entry: boolean; imports: readonly string[] }>();
		const roots = new Set<string>();
		const quiet = new Set<string>();
		const loud = new Set<string>();
		const beside = new Set<string>();
		this.#beside = beside;
		for (const id of ids) {
			const m = info(id);
			if (!m) continue;
			graph.set(id, { entry: m.isEntry, imports: m.importedIds });
			if (typeof m.code === 'string' && ServerChunks.#quiet(m.code)) quiet.add(clean_id(id));
			else loud.add(clean_id(id));
			if (typeof m.code === 'string' && BESIDE_HINT_RE.test(m.code) && BESIDE_RE.test(m.code)) {
				const clean = clean_id(id);
				const name = this.#dependencies?.has(clean) ? this.#dependencies.package(clean) : null;
				if (name) beside.add(name);
			}
			if (m.isEntry) roots.add(id);
			for (const d of m.dynamicallyImportedIds ?? []) roots.add(d);
		}
		for (const clean of loud) quiet.delete(clean);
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
		const nodes = new Map<string, number>();
		const edges: number[][] = [];
		const node = (clean: string): number => {
			let i = nodes.get(clean);
			if (i === undefined) {
				i = edges.length;
				nodes.set(clean, i);
				edges.push([]);
			}
			return i;
		};
		for (const [raw, m] of graph) {
			const from = node(clean_id(raw));
			for (const next of m.imports) edges[from]!.push(node(clean_id(next)));
		}
		const sorted = [...roots].sort();
		const reached = ServerChunks.#reached(
			edges,
			sorted.map((raw) => node(clean_id(raw)))
		);
		const of = new Map<string, string>();
		for (const clean of claimed) of.set(clean, reached(nodes.get(clean)!).join(','));
		const cleans = [...nodes.keys()];
		const start = new Set<string>();
		const settled = new Map<string, string | null | undefined>();
		const settle = (clean: string, trail: Set<string>): string | null | undefined => {
			if (eager.has(clean)) return null;
			if (!claimed.has(clean)) return undefined;
			if (!quiet.has(clean) || trail.has(clean)) return of.get(clean);
			if (settled.has(clean)) return settled.get(clean);
			trail.add(clean);
			let key: string | null | undefined = null;
			for (const next of edges[nodes.get(clean)!]!) {
				const k = settle(cleans[next]!, trail);
				if (k === null) continue;
				if (k === undefined || (key !== null && k !== key)) {
					key = of.get(clean);
					break;
				}
				key = k;
			}
			trail.delete(clean);
			settled.set(clean, key);
			return key;
		};
		for (const clean of quiet) {
			const key = settle(clean, new Set());
			if (key === null) {
				start.add(clean);
				of.delete(clean);
			} else if (key !== undefined) of.set(clean, key);
		}
		this.#start = start;
		const sets = new Map<string, { roots: string; count: number }>();
		for (const key of of.values()) {
			if (sets.has(key)) continue;
			const by: string[] = [];
			const bits = key.split(',').map(Number);
			for (let i = 0; i < sorted.length; i++)
				if ((bits[i >>> 5]! >>> (i & 31)) & 1) by.push(sorted[i]!);
			sets.set(key, { roots: by.join('\n'), count: by.length });
		}
		const order = [...sets]
			.filter(([, s]) => s.count > 0)
			.sort(
				([, a], [, b]) => b.count - a.count || Number(a.roots > b.roots) - Number(a.roots < b.roots)
			);
		const width = String(order.length).length;
		const names = new Map(
			order.map(([key], i) => [key, `${DEPS_CHUNK}-${String(i + 1).padStart(width, '0')}`])
		);
		const deps = new Map<string, string>();
		for (const [clean, key] of of) {
			const name = names.get(key);
			if (name !== undefined) deps.set(clean, name);
		}
		this.#deps = deps;
	}

	static #quiet(code: string): boolean {
		let at = 0;
		for (;;) {
			QUIET_RE.lastIndex = at;
			if (!QUIET_RE.test(code) || QUIET_RE.lastIndex === at) break;
			at = QUIET_RE.lastIndex;
		}
		return code.slice(at).trim() === '';
	}

	static #reached(
		edges: readonly (readonly number[])[],
		roots: readonly number[]
	): (node: number) => Uint32Array {
		const n = edges.length;
		const words = Math.max(1, Math.ceil(roots.length / 32));
		const index = new Int32Array(n).fill(-1);
		const low = new Int32Array(n);
		const comp = new Int32Array(n).fill(-1);
		const on = new Uint8Array(n);
		const stack: number[] = [];
		const call_node = new Int32Array(n);
		const call_edge = new Int32Array(n);
		let next = 0;
		let comps = 0;
		for (let start = 0; start < n; start++) {
			if (index[start] !== -1) continue;
			let depth = 0;
			call_node[0] = start;
			call_edge[0] = 0;
			index[start] = low[start] = next++;
			stack.push(start);
			on[start] = 1;
			while (depth >= 0) {
				const v = call_node[depth]!;
				const out = edges[v]!;
				if (call_edge[depth]! < out.length) {
					const w = out[call_edge[depth]++]!;
					if (index[w] === -1) {
						index[w] = low[w] = next++;
						stack.push(w);
						on[w] = 1;
						depth++;
						call_node[depth] = w;
						call_edge[depth] = 0;
					} else if (on[w]) low[v] = Math.min(low[v]!, index[w]!);
					continue;
				}
				depth--;
				if (depth >= 0) {
					const u = call_node[depth]!;
					low[u] = Math.min(low[u]!, low[v]!);
				}
				if (low[v] !== index[v]) continue;
				let w: number;
				do {
					w = stack.pop()!;
					on[w] = 0;
					comp[w] = comps;
				} while (w !== v);
				comps++;
			}
		}
		const members: number[][] = Array.from({ length: comps }, () => []);
		for (let v = 0; v < n; v++) members[comp[v]!]!.push(v);
		const bits = new Uint32Array(comps * words);
		roots.forEach((root, i) => (bits[comp[root]! * words + (i >>> 5)]! |= 1 << (i & 31)));
		for (let c = comps - 1; c >= 0; c--)
			for (const v of members[c]!)
				for (const w of edges[v]!) {
					const d = comp[w]!;
					if (d !== c) for (let k = 0; k < words; k++) bits[d * words + k]! |= bits[c * words + k]!;
				}
		return (node) => bits.subarray(comp[node]! * words, comp[node]! * words + words);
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

	/** The build's line naming the bundled packages whose code reads a path beside its own module
	 *  (`jumpstart_file_beside`), or null when none does. */
	beside(): string | null {
		if (this.#beside.size === 0) return null;
		const n = this.#beside.size;
		const count = `${n} bundled ${n === 1 ? 'package' : 'packages'}`;
		return line('jumpstart_file_beside', { count, list: [...this.#beside].sort().join(', ') });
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
		const resolved = (root: string, logger: Pick<Logger, 'info' | 'warn'>) => {
			this.root(root);
			this.#logged = logger;
		};
		let entry: string | null = null;
		const reset = (id: string | null) => {
			this.#regions.reset();
			entry = id;
		};
		const graph = (ids: Iterable<string>, info: Parameters<ServerChunks['graph']>[1]) =>
			this.graph(ids, info, entry);
		const report = (bundle: Record<string, OutputChunk>, config: true | readonly string[]) => {
			this.#logged?.info(this.externals(bundle, config).report());
			const beside = this.beside();
			if (beside !== null) this.#logged?.warn(beside);
		};
		return {
			name: '@ogygia/jumpstart:server',
			apply: 'build',
			configEnvironment: (name, _config, env) => environment(name, env.command),
			configResolved: (config) => resolved(config.root, config.logger),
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
