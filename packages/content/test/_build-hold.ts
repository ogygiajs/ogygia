/**
 * A Vite plugin that builds the client graph in a chosen order: a hook waits until named gates
 * open, and other hooks open them. The #2184 ordering builds (cold-warm-build.test.ts) use it to
 * make the bundler reach one importer of a shared module before another. A build config imports
 * this file by its absolute path.
 *
 * A resolve rule acts only on the bundler's own resolve of an import, never on a resolve another
 * plugin asks for from inside a hook (ogygia's export index resolves through barrels that way).
 *
 * A hook that waits opens the gate `holding <its module>` (the importer, for a resolve): a build can
 * hold a module until another is held, so the order it checks is the only one it can take.
 *
 * A wait never hangs: once the bundler has nothing left to do but the held hooks (every module it
 * began is transformed and parsed, every import it listed is begun or external, no resolve is in
 * flight), no gate can open any more, and each held hook fails the build naming what it waited for.
 */
import { writeFileSync } from 'node:fs';
import type { Plugin } from 'vite';

/** The file a build writes, in its root, when a hold had to wait (the order was not the bundler's own). */
export const HELD_MARK = 'order-held.txt';

/** Which gates each hook waits for before it runs, and which it opens once it has run. */
export interface HoldRules {
	before_resolve?(source: string, importer: string | undefined): readonly string[];
	after_resolve?(source: string, importer: string | undefined): readonly string[];
	before_load?(id: string): readonly string[];
	after_transform?(id: string): readonly string[];
}

type Passed = 'open' | 'idle';

interface Resolver {
	resolve(
		source: string,
		importer?: string,
		options?: { skipSelf?: boolean }
	): Promise<{ id: string; external?: unknown } | null>;
}

interface Waiter {
	readonly gates: readonly string[];
	readonly held: string;
	readonly settle: (passed: Passed) => void;
}

class ClientGraph {
	readonly #open = new Set<string>();
	readonly #waiters = new Set<Waiter>();
	readonly #loaded = new Set<string>();
	readonly #transformed = new Set<string>();
	readonly #imports = new Map<string, readonly string[]>();
	readonly #external = new Set<string>();
	#resolving = 0;
	#moves = 0;
	#check_queued = false;
	#resolver: Resolver | null = null;

	/** Whether a resolve from `importer` is the bundler's own: it resolves a module's imports after the module's transform and before its moduleParsed. */
	resolving_imports_of(importer: string | undefined): boolean {
		return (
			importer !== undefined && this.#transformed.has(importer) && !this.#imports.has(importer)
		);
	}

	closed(gates: readonly string[]): string[] {
		return gates.filter((gate) => !this.#open.has(gate));
	}

	open(gates: readonly string[]): void {
		for (const gate of gates) this.#open.add(gate);
		for (const waiter of this.#waiters)
			if (this.closed(waiter.gates).length === 0) {
				this.#waiters.delete(waiter);
				waiter.settle('open');
			}
	}

	pass(gates: readonly string[], held: string): Promise<Passed> {
		if (this.closed(gates).length === 0) return Promise.resolve('open');
		writeFileSync(HELD_MARK, 'held');
		const { promise, resolve } = Promise.withResolvers<Passed>();
		this.#waiters.add({ gates, held, settle: resolve });
		this.open([`holding ${held}`]);
		this.#queue_check();
		return promise;
	}

	async resolve<Resolved extends { id: string; external?: unknown }>(
		resolver: {
			resolve(source: string, importer?: string, options?: object): Promise<Resolved | null>;
		},
		source: string,
		importer: string | undefined,
		options: object
	): Promise<Resolved | null> {
		this.#moved(resolver);
		this.#resolving++;
		try {
			const resolved = await resolver.resolve(source, importer, { ...options, skipSelf: true });
			if (resolved?.external) this.#external.add(resolved.id);
			return resolved;
		} finally {
			this.#resolving--;
			this.#moved(resolver);
		}
	}

	loaded(resolver: Resolver, id: string): void {
		this.#loaded.add(id);
		this.#moved(resolver);
	}

	transformed(resolver: Resolver, id: string): void {
		this.#transformed.add(id);
		this.#moved(resolver);
	}

	parsed(resolver: Resolver, id: string, imports: readonly string[]): void {
		this.#imports.set(id, imports);
		this.#moved(resolver);
	}

	#moved(resolver: Resolver): void {
		this.#resolver = resolver;
		this.#moves++;
		this.#queue_check();
	}

	#queue_check(): void {
		if (this.#check_queued || this.#waiters.size === 0) return;
		this.#check_queued = true;
		setImmediate(() => {
			this.#check_queued = false;
			void this.#check();
		});
	}

	#busy(): boolean {
		if (this.#resolving > 0) return true;
		const held = new Set([...this.#waiters].map((waiter) => waiter.held));
		for (const id of this.#loaded)
			if (!held.has(id) && !(this.#transformed.has(id) && this.#imports.has(id))) return true;
		return false;
	}

	#unbegun(): Array<{ id: string; importer: string }> {
		const out: Array<{ id: string; importer: string }> = [];
		for (const [importer, imports] of this.#imports)
			for (const id of imports)
				if (!this.#loaded.has(id) && !this.#transformed.has(id) && !this.#external.has(id))
					out.push({ id, importer });
		return out;
	}

	async #check(): Promise<void> {
		if (this.#waiters.size === 0 || this.#busy()) return;
		const moves = this.#moves;
		const unbegun = this.#unbegun();
		if (unbegun.length > 0) {
			const resolver = this.#resolver;
			if (resolver === null) return;
			// @why an import the bundler's own `external` option matches never reaches a resolveId or load hook, and its module info reads as a module still loading (test: build-hold.test.ts › a held build whose gate only the held import itself could open fails, naming what it waited for, instead of waiting forever (#2343))
			for (const { id, importer } of unbegun) {
				const resolved = await resolver.resolve(id, importer, { skipSelf: true });
				if (!resolved?.external) return;
				this.#external.add(id);
			}
			this.#queue_check();
			return;
		}
		await new Promise((settle) => setImmediate(settle));
		if (this.#moves !== moves || this.#busy() || this.#unbegun().length > 0) return;
		for (const waiter of this.#waiters) waiter.settle('idle');
		this.#waiters.clear();
	}
}

/** The hold plugin: `rules` act in the client environment only. */
export function hold(name: string, rules: HoldRules): Plugin {
	const graph = new ClientGraph();
	const idle = (what: string, gates: readonly string[]): string =>
		`${name}: ${what} waited for ${graph.closed(gates).join(', ')}, but the bundler went idle before any hook opened them: in this graph nothing but the held hook reaches them, so this order cannot be built`;
	return {
		name,
		enforce: 'pre',
		async resolveId(source, importer, options) {
			if (this.environment.name !== 'client') return null;
			const edge = graph.resolving_imports_of(importer);
			const before = edge ? (rules.before_resolve?.(source, importer) ?? []) : [];
			if ((await graph.pass(before, importer ?? '')) === 'idle')
				this.error(idle(`resolving ${source} from ${importer ?? 'an entry'}`, before));
			const resolved = await graph.resolve(this, source, importer, options);
			if (edge) graph.open(rules.after_resolve?.(source, importer) ?? []);
			return resolved;
		},
		async load(id) {
			if (this.environment.name !== 'client') return null;
			graph.loaded(this, id);
			const before = rules.before_load?.(id) ?? [];
			if ((await graph.pass(before, id)) === 'idle') this.error(idle(`loading ${id}`, before));
			return null;
		},
		transform: {
			order: 'post',
			handler(_code, id) {
				if (this.environment.name !== 'client') return null;
				graph.transformed(this, id);
				graph.open(rules.after_transform?.(id) ?? []);
				return null;
			}
		},
		moduleParsed(info) {
			if (this.environment.name !== 'client') return;
			graph.parsed(this, info.id, [...info.importedIds, ...info.dynamicallyImportedIds]);
		}
	};
}
