/** The steps of a machine, as written: each state, and the states it steps to. */
export class StepMap {
	readonly #steps: Readonly<Record<string, readonly string[]>>;

	constructor(steps: Readonly<Record<string, readonly string[]>>) {
		this.steps = steps;
	}

	/** Every step, as `from>to`. */
	pairs(): string[] {
		return Object.entries(this.steps).flatMap(StepMap.#pairs_of);
	}

	/** The states `s` reaches in one or more steps. */
	reach(s: string): string[] {
		const out = new Set<string>();
		const todo = [...this.steps[s]!];
		for (let x = todo.pop(); x !== undefined; x = todo.pop())
			if (!out.has(x)) {
				out.add(x);
				todo.push(...this.steps[x]!);
			}
		return [...out];
	}

	/** The fewest steps from `from` to `to`, or -1 if `to` is out of reach. */
	distance(from: string, to: string): number {
		let at = [from];
		for (let d = 0; at.length > 0; d++) {
			if (at.includes(to)) return d;
			at = at.flatMap(this.#steps_of.bind(this));
		}
		return -1;
	}

	#steps_of(s: string): readonly string[] {
		return this.steps[s]!;
	}

	static #pairs_of(this: void, [from, tos]: [string, readonly string[]]): string[] {
		return tos.map(StepMap.#pair.bind(undefined, from));
	}

	static #pair(this: void, from: string, to: string): string {
		return `${from}>${to}`;
	}
}
