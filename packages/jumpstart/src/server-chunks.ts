import type { EnvironmentOptions, Logger, Plugin } from 'vite';
import type { RegionsSeam } from '@ogygia/compiler/vite';
import { Dependencies } from './dependencies.ts';
import { Externals } from './externals.ts';
import { line } from './messages.ts';
import type { Options } from './options.ts';
import { RegionGroups, SHARED_CHUNK, clean_id } from './regions.ts';

const SERVER_ENVIRONMENT = 'ssr';
/** The chunk the framework and every dependency go in. */
export const SERVER_CHUNK = 'server';

/** The chunks the build names itself: none matches `REGISTRY_CHUNK_RE`, so no registry's group
 *  can share one's name (test/regions.test.ts). */
export const RESERVED_CHUNKS: readonly string[] = [SERVER_CHUNK, SHARED_CHUNK];

const NO_REGIONS: Pick<RegionsSeam, 'hosts'> = { hosts: () => new Map() };
// @why Rolldown before 1.3.3 deadlocks a SvelteKit 2 server build under strictExecutionOrder, rolldown/rolldown#11724 (test: server-chunks.test.ts › keeps when each module runs on Rolldown 1.3.3 or later, and on an older one says, in one coded line, that every bundled dependency runs at server start)
const STRICT_ORDER_SINCE: readonly number[] = [1, 3, 3];
const VERSION_RE = /^(\d+)\.(\d+)\.(\d+)(-)?/;
const BESIDE_HINT_RE = /import\.meta|__dirname|__filename/;
const BESIDE_RE =
	/new\s+URL\(\s*(['"`])(?![a-zA-Z][\w+.-]*:|\/)[^'"`]+\1\s*,\s*import\.meta\.url\s*\)|(?:join|resolve)\(\s*(?:__dirname|__filename|import\.meta\.dirname|import\.meta\.filename)\s*,\s*['"`]|(?:__dirname|__filename|import\.meta\.dirname|import\.meta\.filename)\s*\+\s*['"`]/;

/** A server output chunk, as far as the external report reads it. */
export interface OutputChunk {
	type: 'chunk' | 'asset';
	imports?: readonly string[];
	dynamicImports?: readonly string[];
}

/** Does Rolldown `version` keep each module's run time under strictExecutionOrder in a SvelteKit
 *  server build? A prerelease of the first such version does not count. */
export function keeps_run_order(version: string): boolean {
	const m = VERSION_RE.exec(version);
	if (!m) return false;
	for (let i = 0; i < STRICT_ORDER_SINCE.length; i++) {
		const d = Number(m[i + 1]) - STRICT_ORDER_SINCE[i]!;
		if (d !== 0) return d > 0;
	}
	return m[4] === undefined;
}

/**
 * The shape of the server build: the options the SSR environment gets, the chunk groups and what
 * decides each module's group, and the build's report at the end.
 */
export class ServerChunks {
	readonly #options: Options;
	#regions = new RegionGroups(NO_REGIONS);
	#dependencies: Dependencies | null = null;
	#beside: ReadonlySet<string> = new Set();
	#rolldown: string | null = null;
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

	/** Does the module `id` go in the framework chunk? A dependency that no region is built from. */
	framework(id: string): boolean {
		const clean = clean_id(id);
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

	/** Reads the built server graph (`ids`, `info` as Rolldown's `getModuleIds`, `getModuleInfo`). */
	graph(
		ids: Iterable<string>,
		info: (id: string) => {
			isEntry: boolean;
			importedIds: readonly string[];
			code?: string | null;
		} | null
	): void {
		const graph = new Map<string, { entry: boolean; imports: readonly string[] }>();
		const beside = new Set<string>();
		for (const id of ids) {
			const m = info(id);
			if (!m) continue;
			graph.set(id, { entry: m.isEntry, imports: m.importedIds });
			const code = m.code;
			if (typeof code === 'string' && BESIDE_HINT_RE.test(code) && BESIDE_RE.test(code)) {
				const clean = clean_id(id);
				const name = this.#dependencies?.has(clean) ? this.#dependencies.package(clean) : null;
				if (name) beside.add(name);
			}
		}
		this.#beside = beside;
		this.#regions.shape(graph, (id) => this.framework(id));
	}

	/** What the SSR environment of a build on Rolldown `rolldown` (its version) gets: on one that
	 *  keeps each module's run time ({@link keeps_run_order}), strictExecutionOrder, so a module
	 *  runs when, and in the order, it would without jumpstart, whatever chunk it is in. */
	environment(rolldown: string): EnvironmentOptions {
		this.#rolldown = rolldown;
		return {
			resolve: { noExternal: true, external: [...this.#options.external] },
			build: {
				rolldownOptions: {
					output: {
						...(keeps_run_order(rolldown) ? { strictExecutionOrder: true } : {}),
						codeSplitting: {
							groups: [
								{ name: SERVER_CHUNK, test: (id) => this.framework(id), priority: 3 },
								{ name: SHARED_CHUNK, test: (id) => this.shared(id), priority: 2 },
								{ name: (id) => this.region(id), debugName: 'regions', priority: 1 }
							]
						}
					}
				}
			}
		};
	}

	/** The build's line saying its Rolldown cannot keep each module's run time
	 *  (`jumpstart_run_order`), or null when it can or no server build was shaped. */
	order(): string | null {
		if (this.#rolldown === null || keeps_run_order(this.#rolldown)) return null;
		return line('jumpstart_run_order', { version: this.#rolldown });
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
		const environment = (name: string, command: string, rolldown: string) =>
			name === SERVER_ENVIRONMENT && command === 'build' ? this.environment(rolldown) : undefined;
		const resolved = (root: string, logger: Pick<Logger, 'info' | 'warn'>) => {
			this.root(root);
			this.#logged = logger;
		};
		const reset = () => this.#regions.reset();
		const graph = (ids: Iterable<string>, info: Parameters<ServerChunks['graph']>[1]) =>
			this.graph(ids, info);
		const report = (bundle: Record<string, OutputChunk>, config: true | readonly string[]) => {
			this.#logged?.info(this.externals(bundle, config).report());
			for (const warning of [this.order(), this.beside()])
				if (warning !== null) this.#logged?.warn(warning);
		};
		return {
			name: '@ogygia/jumpstart:server',
			apply: 'build',
			configEnvironment(name, _config, env) {
				return environment(name, env.command, this.meta.rolldownVersion);
			},
			configResolved: (config) => resolved(config.root, config.logger),
			buildStart() {
				if (this.environment.name === SERVER_ENVIRONMENT) reset();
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
