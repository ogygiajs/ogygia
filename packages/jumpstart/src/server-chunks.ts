import type { EnvironmentOptions, ESTree, Logger, Plugin, ViteBuilder } from 'vite';
import type { RegionsSeam } from '@ogygia/compiler/vite';
import { await_cycle, rendered_init, type AwaitCycle, type RenderedInit } from './await-cycle.ts';
import { reads_beside } from './beside.ts';
import { Dependencies } from './dependencies.ts';
import { Externals } from './externals.ts';
import { OgygiaError, line } from './messages.ts';
import type { Options } from './options.ts';
import { RegionGroups, SHARED_CHUNK, clean_id } from './regions.ts';

const SERVER_ENVIRONMENT = 'ssr';
/** The chunk the framework and every dependency go in. */
export const SERVER_CHUNK = 'server';

/** The chunks the build names itself: none matches `REGISTRY_CHUNK_RE`, so no registry's group
 *  can share one's name (test/regions.test.ts). */
export const RESERVED_CHUNKS: readonly string[] = [SERVER_CHUNK, SHARED_CHUNK];

const NO_REGIONS: Pick<RegionsSeam, 'hosts'> = { hosts: () => new Map() };
// @why Rolldown before 1.3.3 deadlocks a SvelteKit 2 server build under strictExecutionOrder, rolldown/rolldown#11724 (test: test/server-chunks.test.ts › keeps when each module runs on Rolldown 1.3.3 or later, and on an older one says, in one coded line, that every bundled dependency runs at server start)
const STRICT_ORDER_SINCE: readonly number[] = [1, 3, 3];
const VERSION_RE = /^(\d+)\.(\d+)\.(\d+)(-)?/;

const NODE_MODULES = '/node_modules/';

/** A server output chunk, as far as the build's checks and report read it. */
export interface OutputChunk {
	type: 'chunk' | 'asset';
	imports?: readonly string[];
	dynamicImports?: readonly string[];
	modules?: Record<string, { code: string | null }>;
}

/** A module of the built server graph, as Rolldown's `getModuleInfo` gives it. */
export interface ModuleInfo {
	isEntry: boolean;
	importedIds: readonly string[];
	code?: string | null;
	inputFormat?: 'es' | 'cjs' | 'unknown';
}

/** Rolldown's parser, as a plugin's `this.parse`. */
export type Parse = (code: string, options: { sourceType: 'module' }) => ESTree.Program;

type Order =
	| { kind: 'strict' }
	| { kind: 'configured' }
	| { kind: 'older'; version: string | null }
	| { kind: 'cycle'; found: AwaitCycle };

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
	#order: Order | null = null;
	#imports: ReadonlyMap<string, readonly string[]> = new Map();
	#found: AwaitCycle | null = null;
	#fallback: AwaitCycle | null = null;
	#root = '';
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
		this.#root = root.replaceAll('\\', '/');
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
	graph(ids: Iterable<string>, info: (id: string) => ModuleInfo | null): void {
		const graph = new Map<string, { entry: boolean; imports: readonly string[] }>();
		const imports = new Map<string, readonly string[]>();
		const beside = new Set<string>();
		for (const id of ids) {
			const m = info(id);
			if (!m) continue;
			graph.set(id, { entry: m.isEntry, imports: m.importedIds });
			if (m.inputFormat !== 'cjs') imports.set(id, m.importedIds);
			const code = m.code;
			if (typeof code === 'string' && reads_beside(code)) {
				const clean = clean_id(id);
				const name = this.#dependencies?.has(clean) ? this.#dependencies.package(clean) : null;
				if (name) beside.add(name);
			}
		}
		this.#beside = beside;
		this.#imports = imports;
		this.#regions.shape(graph, (id) => this.framework(id));
	}

	/** Under strictExecutionOrder, the module of the server output `bundle` (parsed with `parse`)
	 *  that still awaits at its top level at or below an import cycle of the built graph, which
	 *  Rolldown would never finish running, or null. */
	stuck(bundle: Record<string, OutputChunk>, parse: Parse): AwaitCycle | null {
		if (this.#order?.kind !== 'strict') return null;
		const rendered = new Map<string, RenderedInit>();
		for (const chunk of Object.values(bundle))
			for (const [id, m] of Object.entries(chunk.modules ?? {}))
				if (typeof m.code === 'string' && m.code.includes('await'))
					rendered.set(id, rendered_init(parse(m.code, { sourceType: 'module' })));
		const inits = new Set<string | null>();
		for (const r of rendered.values()) if (r.name !== null) inits.add(r.name);
		const awaits = (id: string) => rendered.get(id)?.awaits.some((a) => !inits.has(a)) === true;
		this.#found = await_cycle(this.#imports, awaits);
		return this.#found;
	}

	/** What the SSR environment of a build on Rolldown `rolldown` (its version, when Vite gives it)
	 *  gets: every dependency bundled, and the chunk groups. */
	environment(rolldown: string | undefined): EnvironmentOptions {
		this.#rolldown = typeof rolldown === 'string' ? rolldown : null;
		return {
			resolve: { noExternal: true, external: [...this.#options.external] },
			build: {
				rolldownOptions: {
					output: {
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

	/**
	 * The server build's strictExecutionOrder, from the one the Vite config set (`configured`), kept
	 * when set: on a Rolldown that keeps each module's run time ({@link keeps_run_order}) it is on,
	 * so a module runs when, and in the order, it would without jumpstart, whatever chunk it is in;
	 * off on an older one, and off in the build `vite build` makes again when the first found a
	 * top-level await under an import cycle ({@link ServerChunks.retry}).
	 */
	strict(configured: boolean | undefined): boolean | undefined {
		const version = this.#rolldown;
		if (configured !== undefined) this.#order = { kind: 'configured' };
		else if (version === null || !keeps_run_order(version))
			this.#order = { kind: 'older', version };
		else if (this.#fallback !== null) this.#order = { kind: 'cycle', found: this.#fallback };
		else this.#order = { kind: 'strict' };
		if (this.#order.kind === 'configured') return configured;
		return this.#order.kind === 'strict';
	}

	/** The error that stops a server build whose graph has a top-level await under an import
	 *  cycle (`jumpstart_await_cycle`). */
	stopped(found: AwaitCycle): Error {
		return new OgygiaError('jumpstart_await_cycle', {
			module: this.#shown(found.module),
			cycle: found.cycle.map((id) => this.#shown(id)).join(' → ')
		});
	}

	/** Has `builder` build the server again, without strictExecutionOrder, when its first build
	 *  stopped on a top-level await under an import cycle. */
	retry(builder: Pick<ViteBuilder, 'build'>): void {
		const build = builder.build.bind(builder);
		builder.build = async (environment) => {
			try {
				return await build(environment);
			} catch (e) {
				const found = this.#found;
				if (environment.name !== SERVER_ENVIRONMENT || found === null || this.#fallback !== null)
					throw e;
				this.#fallback = found;
				return build(environment);
			}
		};
	}

	/** The build's line saying it could not keep each module's run time (`jumpstart_run_order`),
	 *  and why, or null when it could, the Vite config chose, or no server build was shaped. */
	order(): string | null {
		const order = this.#order;
		if (order === null || order.kind === 'strict' || order.kind === 'configured') return null;
		if (order.kind === 'older') {
			const which =
				order.version === null
					? 'a Rolldown that does not give its version'
					: `Rolldown ${order.version}`;
			return line('jumpstart_run_order', {
				reason: `${which} cannot keep when each one runs (update Rolldown to 1.3.3 or later: Vite 8.4 or later installs it with a fresh lockfile)`
			});
		}
		const { module, cycle } = order.found;
		return line('jumpstart_run_order', {
			reason: `${this.#shown(module)} awaits at its top level under the import cycle ${cycle.map((id) => this.#shown(id)).join(' → ')}, which Rolldown's strictExecutionOrder never finishes running, so the server was built again without it`
		});
	}

	#shown(id: string): string {
		const clean = clean_id(id);
		const at = clean.lastIndexOf(NODE_MODULES);
		if (at !== -1) return clean.slice(at + NODE_MODULES.length);
		const root = `${this.#root}/`;
		return this.#root !== '' && clean.startsWith(root) ? clean.slice(root.length) : clean;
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
		const environment = (name: string, command: string, rolldown: string | undefined) =>
			name === SERVER_ENVIRONMENT && command === 'build' ? this.environment(rolldown) : undefined;
		const resolved = (root: string, logger: Pick<Logger, 'info' | 'warn'>) => {
			this.root(root);
			this.#logged = logger;
		};
		const reset = () => {
			this.#regions.reset();
			this.#found = null;
		};
		const retry = (builder: ViteBuilder) => this.retry(builder);
		const strict = (configured: boolean | undefined) => this.strict(configured);
		const graph = (ids: Iterable<string>, info: (id: string) => ModuleInfo | null) =>
			this.graph(ids, info);
		const report = (
			bundle: Record<string, OutputChunk>,
			config: true | readonly string[],
			parse: Parse
		) => {
			const found = this.stuck(bundle, parse);
			if (found !== null) throw this.stopped(found);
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
			buildApp: { order: 'pre', handler: async (builder) => retry(builder) },
			outputOptions(options) {
				if (this.environment.name !== SERVER_ENVIRONMENT) return null;
				const configured = options.strictExecutionOrder;
				const chosen = strict(configured);
				return chosen === configured ? null : { ...options, strictExecutionOrder: chosen };
			},
			buildStart() {
				if (this.environment.name === SERVER_ENVIRONMENT) reset();
			},
			buildEnd() {
				if (this.environment.name === SERVER_ENVIRONMENT)
					graph(this.getModuleIds(), (id) => this.getModuleInfo(id));
			},
			generateBundle(_output, bundle) {
				if (this.environment.name === SERVER_ENVIRONMENT)
					report(bundle, this.environment.config.resolve.external, (code, options) =>
						this.parse(code, options)
					);
			}
		};
	}
}
