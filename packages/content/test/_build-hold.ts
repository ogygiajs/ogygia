/**
 * A Vite plugin that builds the client graph in a chosen order: a hook waits until named gates
 * open, and other hooks open them. The #2184 ordering builds (cold-warm-build.test.ts) use it to
 * make the bundler reach one importer of a shared module before another. A build config imports
 * this file by its absolute path.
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

class Gates {
	readonly #open = new Set<string>();
	readonly #waiters = new Set<{ gates: readonly string[]; settle: () => void }>();

	open(gates: readonly string[]): void {
		for (const gate of gates) this.#open.add(gate);
		for (const waiter of this.#waiters)
			if (waiter.gates.every((gate) => this.#open.has(gate))) {
				this.#waiters.delete(waiter);
				waiter.settle();
			}
	}

	async pass(gates: readonly string[]): Promise<void> {
		if (gates.every((gate) => this.#open.has(gate))) return;
		writeFileSync(HELD_MARK, 'held');
		const { promise, resolve } = Promise.withResolvers<void>();
		this.#waiters.add({ gates, settle: resolve });
		await promise;
	}
}

/** The hold plugin: `rules` act in the client environment only. */
export function hold(name: string, rules: HoldRules): Plugin {
	const gates = new Gates();
	return {
		name,
		enforce: 'pre',
		async resolveId(source, importer, options) {
			if (this.environment.name !== 'client') return null;
			const before = rules.before_resolve?.(source, importer) ?? [];
			const after = rules.after_resolve?.(source, importer) ?? [];
			if (before.length === 0 && after.length === 0) return null;
			await gates.pass(before);
			const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
			gates.open(after);
			return resolved;
		},
		async load(id) {
			if (this.environment.name !== 'client') return null;
			await gates.pass(rules.before_load?.(id) ?? []);
			return null;
		},
		transform: {
			order: 'post',
			handler(_code, id) {
				if (this.environment.name === 'client') gates.open(rules.after_transform?.(id) ?? []);
				return null;
			}
		}
	};
}
