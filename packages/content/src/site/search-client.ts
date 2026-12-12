import {
	backoffAfter,
	machine,
	policy,
	scope,
	STALE,
	type Policy,
	type Scope
} from '@ogygia/machine';
import type { SearchHit } from './search.ts';

const TRAILING_SLASHES_RE = /\/+$/;

export type SearchClientOptions = {
	/** Mount prefix — hit hrefs AND the index location derive from it (default `''`, root mount). */
	base?: string;
	/** Where the index is mounted. Convention: `{base}/search.json`. Override only if you mounted
	 *  `site.emit.search()` somewhere else. */
	endpoint?: string;
	/** Result cap (default 10). */
	limit?: number;
};

const SEARCH_RECONNECT: Policy = policy({ backoff: [0, 1000, 5000, 30_000], jitter: 0.2 });

/** One worker, from start to end. It is ended only once it has loaded its code: a worker asked to
 *  end before then ends when it first speaks (its `up`, or an error), or when `ending` runs out. */
const worker_life = machine<{ starting: {}; up: {}; ending: {}; ended: {} }>()({
	name: 'search worker',
	initial: 'starting',
	steps: { starting: ['up', 'ending'], up: ['ended'], ending: ['ended'], ended: [] },
	after: { ending: { ms: 10_000, to: 'ended' } }
});

type WorkerLife = ReturnType<typeof worker_life.create>;

/** The worker spoke, so its code has loaded: end it now if that was asked for. */
function heard(life: WorkerLife, worker: Worker): void {
	if (life.move('starting', 'up')) life.scope.defer(() => worker.terminate());
	else life.move('ending', 'ended');
}

/** End the worker: now when it has loaded, else once it does. */
function end(life: WorkerLife, worker: Worker): void {
	if (life.move('up', 'ended')) return;
	// @why WebKit on Linux breaks its network process when a module worker is terminated while it still loads its modules (#2841) (test: test/search-client.test.ts › a client destroyed while its worker still loads leaves the worker alone until it has loaded, then ends it)
	if (life.move('starting', 'ending')) life.scope.defer(() => worker.terminate());
}

type Link = { worker: Worker; life: Scope };

const lifecycle = machine<{
	idle: { attempt: number };
	loading: { attempt: number; link: Link };
	ready: { link: Link; attempt: number };
	failed: { error: Error; attempt: number };
	destroyed: {};
}>()({
	name: 'search client',
	initial: 'idle',
	steps: {
		idle: ['loading', 'failed', 'destroyed'],
		loading: ['ready', 'failed', 'destroyed'],
		ready: ['ready', 'failed', 'destroyed'],
		failed: ['idle', 'destroyed'],
		destroyed: []
	},
	after: {
		failed: {
			ms: (s) => backoffAfter(SEARCH_RECONNECT, s.attempt),
			to: 'idle',
			data: (s) => ({ attempt: s.attempt })
		}
	}
});

type Waiting = { resolve: (hits: SearchHit[]) => void; reject: (error: Error) => void };

/**
 * On-device search: a Web Worker over the prerendered `search.json` (`site.emit.search()`), fetched
 * and indexed once, so a query costs no network. `const s = new SearchClient({ base: '/docs' })`,
 * then `s.query(q)`. The `<Search>` brick uses it (inside a `<Shell>` with no arguments). Browser
 * only: it starts a `Worker`. A dynamic site whose corpus stays on the server uses
 * `remotes(site).search` instead.
 *
 * Every query is answered or rejected: a failed query, a failed load, a worker crash and
 * `destroy()` each reject what waits (#207). A crash or a failed load is not the end: the next term
 * starts a new worker and loads the index again, waiting longer between tries while they keep
 * failing.
 */
export class SearchClient {
	/** Resolves once the index is first fetched + built (rejects when that load fails, the worker
	 *  crashes first, or on `destroy()`). */
	readonly ready: Promise<void>;
	#base: string;
	#limit: number;
	#url: string;
	#seq = 0;
	#pending = new Map<number, Waiting>();
	#state = lifecycle.create({ attempt: 0 });

	constructor(opts: SearchClientOptions = {}) {
		const base = (this.#base = (opts.base ?? '').replace(TRAILING_SLASHES_RE, ''));
		this.#limit = opts.limit ?? 10;
		this.#url = opts.endpoint ?? `${base}/search.json`;

		// oxlint-disable-next-line ogygia/stale-whole -- a race: the one wait that settles first is the answer, checked for STALE below
		this.ready = Promise.race([this.#state.wait('ready'), this.#state.wait('failed')]).then((s) => {
			if (s === STALE || s.kind !== 'ready') throw this.#error();
		});
		// oxlint-disable-next-line ogygia/no-silent-failures -- the same failure rejects every query, which the palette shows
		this.ready.catch(() => {});
		this.#connect(1);
	}

	/** Ranked hits for a query (empty string → []). */
	query(q: string): Promise<SearchHit[]> {
		if (!q.trim()) return Promise.resolve([]);
		const s = this.#state.now;
		if (s.kind === 'failed' || s.kind === 'destroyed') return Promise.reject(this.#error());
		const link = s.kind === 'idle' ? this.#connect(s.attempt + 1) : s.link;
		if (!link) return Promise.reject(this.#error());
		const { worker } = link;
		const id = ++this.#seq;
		return new Promise<SearchHit[]>((resolve, reject) => {
			this.#pending.set(id, { resolve, reject });
			worker.postMessage({ type: 'query', id, q, base: this.#base, limit: this.#limit });
		});
	}

	/** Terminate the worker: waiting queries, and later ones, are rejected. */
	destroy(): void {
		if (this.#state.now.kind === 'destroyed') return;
		this.#drop_link();
		this.#state.go('destroyed');
		this.#reject_all();
	}

	/** A new worker, loading the index: try `attempt` since a query was last answered. A worker that
	 *  cannot start fails as a crash does. */
	#connect(attempt: number): Link | null {
		let worker: Worker;
		try {
			worker = new Worker(new URL('./search-worker.js', import.meta.url), { type: 'module' });
		} catch (cause) {
			const error = cause instanceof Error ? cause : new Error(String(cause));
			this.#state.go('failed', { error, attempt });
			return null;
		}
		const boot = worker_life.create();
		const life = scope();
		life.defer(() => {
			worker.onmessage = () => heard(boot, worker);
			worker.onerror = () => heard(boot, worker);
			end(boot, worker);
		});
		worker.onmessage = (e: MessageEvent) => {
			heard(boot, worker);
			const m = e.data as { type: string; id?: number; hits?: SearchHit[]; message?: string };
			if (m.type === 'result' && m.id !== undefined) {
				this.#settle(m.id)?.resolve(m.hits ?? []);
				this.#answered();
			} else if (m.type === 'ready') this.#loaded();
			else if (m.type === 'error' && m.id !== undefined)
				this.#settle(m.id)?.reject(new Error(m.message ?? 'search query failed'));
			else if (m.type === 'error')
				this.#fail(new Error(m.message ?? 'search index failed to load'));
		};
		// @why a worker that fails to start sends no message: only onerror can reject what waits (test: test/search-client.test.ts › the worker crashes: waiting queries, and a term before the retry, are rejected)
		worker.onerror = (e: ErrorEvent) => {
			heard(boot, worker);
			this.#fail(new Error(e.message || `search worker failed to start (${this.#url})`));
		};
		const link = { worker, life };
		this.#state.go('loading', { attempt, link });
		worker.postMessage({ type: 'load', url: this.#url });
		return link;
	}

	#loaded(): void {
		const s = this.#state.now;
		if (s.kind === 'loading') this.#state.go('ready', { link: s.link, attempt: s.attempt });
	}

	/** A query was answered: the worker works, so a later crash starts the tries over. */
	#answered(): void {
		const s = this.#state.now;
		if (s.kind === 'ready' && s.attempt !== 0)
			this.#state.go('ready', { link: s.link, attempt: 0 });
	}

	/** Why queries are refused now. */
	#error(): Error {
		const s = this.#state.now;
		return s.kind === 'failed' ? s.error : new Error('search client destroyed');
	}

	/** The index failed to load, or the worker crashed: everything waiting is rejected with why, and
	 *  the next term after the wait tries again. */
	#fail(error: Error): void {
		const s = this.#state.now;
		if (s.kind !== 'loading' && s.kind !== 'ready') return;
		this.#drop_link();
		this.#state.go('failed', { error, attempt: s.attempt });
		this.#reject_all();
	}

	/** Ends the worker of a state that has one. */
	#drop_link(): void {
		const s = this.#state.now;
		if (s.kind === 'loading' || s.kind === 'ready') s.link.life.close();
	}

	#reject_all(): void {
		const error = this.#error();
		for (const waiting of this.#pending.values()) waiting.reject(error);
		this.#pending.clear();
	}

	#settle(id: number): Waiting | undefined {
		const waiting = this.#pending.get(id);
		this.#pending.delete(id);
		return waiting;
	}
}
