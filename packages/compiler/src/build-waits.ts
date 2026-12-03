import path from 'node:path';
import { warn } from './messages.ts';

/** One build's record of its waits for every module (vite/graph-compiled.ts): the modules ogygia's
 *  own resolveId answered as external, and the modules a wait has named already, so each is named
 *  once per build however many waits meet it. */
export class BuildWaits {
	readonly #rel: (abs: string) => string;
	readonly #own_external = new Set<string>();
	readonly #said = new Set<string>();

	/** `rel` names an absolute module path for a message (from the app root). */
	constructor(rel: (abs: string) => string = (abs) => abs) {
		this.#rel = rel;
	}

	/** Notes a resolveId answer of ogygia's own, if it is an external, and returns it. */
	answered<A>(answer: A): A {
		if (typeof answer === 'object' && answer !== null && 'external' in answer && answer.external)
			if ('id' in answer && typeof answer.id === 'string') this.#own_external.add(answer.id);
		return answer;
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
		const modules = fresh
			.map((id) => (path.isAbsolute(id) ? this.#rel(id) : id.replace('\0', '')))
			.join(', ');
		warn(code, {
			modules,
			waited: ms < 1000 ? `${Math.round(ms)} ms` : `${Math.round(ms / 1000)} s`
		});
	}
}
