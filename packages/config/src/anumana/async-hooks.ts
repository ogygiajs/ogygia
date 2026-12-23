/**
 * `node:async_hooks` for anumana (./server.ts): an `AsyncLocalStorage` whose store holds
 * for the synchronous part of `run` alone, so code that reads it after an await reads nothing.
 */
export class AsyncLocalStorage<T> {
	#store: T | undefined = undefined;

	getStore(): T | undefined {
		return this.#store;
	}

	run<R>(store: T, fn: (...args: unknown[]) => R, ...args: unknown[]): R {
		const before = this.#store;
		this.#store = store;
		try {
			return fn(...args);
		} finally {
			this.#store = before;
		}
	}

	exit<R>(fn: (...args: unknown[]) => R, ...args: unknown[]): R {
		const before = this.#store;
		this.#store = undefined;
		try {
			return fn(...args);
		} finally {
			this.#store = before;
		}
	}

	enterWith(store: T): void {
		this.#store = store;
	}

	disable(): void {
		this.#store = undefined;
	}
}
