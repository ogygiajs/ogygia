/**
 * A stand-in for core's plugin app (the seam in ./core-contract.ts): a real read set, a request
 * scope per chain, a chain id, the visitor and browser id a test gives, a small `VIEW` table and a
 * verdict. `@ogygia/flags/testing` drives instances through it until core's own test app speaks
 * the 0.20 request model; then this module goes, and `testRequest` wires core's.
 *
 * @internal
 *
 * @packageDocumentation
 */
import type { RequestEvent } from '@sveltejs/kit';
import { scope, type Scope } from '@ogygia/machine';
import type { PersistLine, Reads, ServerApp, VaryOwner, View, Visitor } from './core-contract.ts';

/** One chain as the fake app keeps it. */
export interface FakeChain {
	readonly id: string;
	readonly kind: 'self' | 'forward' | 'stranger';
	readonly event: RequestEvent;
	readonly scope: Scope;
	readonly visitor: Visitor | undefined;
	readonly browser: string | undefined;
	readonly building: boolean;
	readonly varies: Map<string, string | null>;
	per_visitor: string | null;
	answered: boolean;
	minted: string | undefined;
	readonly late: string[];
}

let next_chain = 0;

/** The fake app: every chain by its root request. */
export class FakeApp implements ServerApp {
	readonly chains: WeakMap<Request, FakeChain> = new WeakMap();
	readonly owners: VaryOwner[] = [];
	readonly changed: (readonly string[])[] = [];
	readonly scope: Scope = scope();
	#unobserved = 0;

	/** Opens a chain for `event`. */
	open(
		event: RequestEvent,
		o: {
			kind: 'self' | 'forward' | 'stranger';
			visitor: Visitor | undefined;
			browser: string | undefined;
			building: boolean;
		}
	): FakeChain {
		const c: FakeChain = {
			id: `chain-${++next_chain}`,
			kind: o.kind,
			event,
			scope: this.scope.child(),
			visitor: o.visitor,
			browser: o.browser,
			building: o.building,
			varies: new Map(),
			per_visitor: null,
			answered: false,
			minted: undefined,
			late: []
		};
		this.chains.set(event.request, c);
		return c;
	}

	chain(request: Request): FakeChain {
		const c = this.chains.get(request);
		if (!c) throw new Error('flags testing: a request no testRequest opened');
		return c;
	}

	visitor(request: Request): Visitor | undefined {
		return this.chain(request).visitor;
	}

	browserId(request: Request): string | undefined {
		const c = this.chain(request);
		if (c.kind !== 'self') return undefined;
		if (c.browser !== undefined) return c.browser;
		c.minted ??= `minted-${c.id}`;
		return c.minted;
	}

	requestOrigin(request: Request): {
		root: Request;
		kind: 'self' | 'forward' | 'stranger';
		id: string;
	} {
		const c = this.chain(request);
		return { root: request, kind: c.kind, id: c.id };
	}

	vary(request: Request, name: string, value?: string): void {
		if (this.#unobserved > 0) return;
		const c = this.chain(request);
		if (value === undefined) {
			c.varies.set(name, null);
			c.per_visitor ??= name;
		} else if (!c.varies.has(name)) c.varies.set(name, value);
	}

	reads(request: Request): Reads {
		const c = this.chain(request);
		return { varies: c.varies, perVisitor: c.per_visitor };
	}

	async varyChanged(_owner: VaryOwner, names: readonly string[]): Promise<void> {
		this.changed.push(names);
	}

	eventOf(request: Request): RequestEvent | undefined {
		return this.chains.get(request)?.event;
	}

	unobserved<T>(work: () => T): T {
		this.#unobserved++;
		try {
			return work();
		} finally {
			this.#unobserved--;
		}
	}

	lateState(request: Request, _owner: VaryOwner, what: string): void {
		const c = this.chain(request);
		c.late.push(what);
		console.warn(`[ogygia] state_after_answer: ${what} changed after the answer left`);
	}

	requestScope(request: Request): Scope {
		return this.chain(request).scope;
	}

	keepAlive(work: Promise<unknown>): void {
		void work;
	}

	#building = false;

	building(): boolean {
		return this.#building;
	}

	/** Runs `work` as a prerender would see it. */
	set_building(on: boolean): void {
		this.#building = on;
	}

	/** Wires `owner` as core's handle does. */
	wire(owner: VaryOwner): void {
		this.owners.push(owner);
		owner.wire?.(this, this.scope);
	}

	/** The answer: every owner's persist lines. */
	persist(request: Request): PersistLine[] {
		const c = this.chain(request);
		c.answered = true;
		const lines: PersistLine[] = [];
		for (const o of this.owners) lines.push(...(o.persist?.(request) ?? []));
		return lines;
	}

	/** The view (a small `VIEW`: §2.6), handed to each owner with its varies. */
	view(
		request: Request,
		v: {
			kind: 'document' | 'data' | 'answer' | 'hole' | 'remote' | 'lookup' | 'sub' | 'fragment';
			purpose?: 'nav' | 'prefetch' | 'history' | 'warm';
			secPurpose?: string;
			ended?: 'body' | 'cancelled' | 'unread';
			viewId?: string;
			seen?: readonly string[];
			status: number;
			now: number;
		}
	): void {
		const c = this.chain(request);
		if (!['document', 'answer', 'hole', 'fragment'].includes(v.kind)) return;
		if (v.purpose === 'history' || v.purpose === 'warm') return;
		if (v.ended && v.ended !== 'body') return;
		if (c.visitor?.bot === true) return;
		const prefetch = v.purpose === 'prefetch' || (v.secPurpose ?? '').includes('prefetch');
		const view: View = {
			kind: v.kind as View['kind'],
			prefetch,
			status: v.status,
			path: c.event.url.pathname,
			served: 'render',
			...(v.viewId ? { id: v.viewId } : {}),
			at: v.now,
			request
		};
		const seen = new Set(v.seen ?? []);
		for (const o of this.owners) {
			const mine = new Map<string, string | null>();
			for (const [k, val] of c.varies) if (k.startsWith(o.prefix) && !seen.has(k)) mine.set(k, val);
			if (mine.size) o.viewed?.(view, mine);
		}
	}
}
