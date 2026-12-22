/**
 * THE CORE SEAM. Everything `@ogygia/flags` uses of core's request model (flags spec §2.1–§2.2:
 * `ogygia/server` and `ogygia/plugin`), declared here and nowhere else in the package, so the change
 * that lands core's request model replaces this one module with imports from `ogygia/server`
 * (`READ`, `Readable`, `Visitor`, `VaryOwnerHandle`) and `ogygia/plugin` (`VaryOwner`, `Carrier`,
 * `EdgeSource`, `PersistLine`, `Reads`, `View`, `ServerApp`, `ownerHandle`). Until then the
 * package's tests drive flags through a fake of `ServerApp` (`./testing-app.ts`).
 *
 * `ServerApp` here is the part of core's plugin app flags calls: §2.2's members, plus
 * `requestScope` (core's `request_scope(root)`, the owner the spec gives every session, §5.1, §18),
 * `keepAlive` (already core's) and `building` (Kit's `building`, which core publishes).
 *
 * @packageDocumentation
 */
import type { RequestEvent } from '@sveltejs/kit';
import type { Scope } from '@ogygia/machine';

/** One protocol for "a value read for a request": gates, page slots, mounts, flags members. */
export const READ: unique symbol = Symbol.for('ogygia.read');
/** A value read for a request. */
export interface Readable<T> {
	[READ](event: { request: Request }): Promise<T>;
}

/** The app's claims about the person (#107): `sub` a signed-in user, `bot` a crawler. Under a
 *  verified federation hop, the hop's claims (with `vid`, the shell's browser id, and `vary`, the
 *  carried varies' values). */
export type Visitor = Record<string, unknown> & { sub?: string; bot?: boolean };

/** The brand that makes a vary owner handle opaque to app code (#89). */
export const OWNER: unique symbol = Symbol.for('ogygia.vary-owner');
/** A plugin's vary owner as the app sees it: opaque, so its hooks are not callable from app code. */
export interface VaryOwnerHandle {
	readonly [OWNER]: true;
	readonly prefix: string;
}

/** A view (§2.6), as core hands it to an owner's `viewed`. */
export interface View {
	readonly kind: 'document' | 'answer' | 'hole' | 'fragment';
	readonly prefetch: boolean;
	readonly status: number;
	readonly path: string;
	readonly served: 'render' | 'store' | 'edge';
	readonly id?: string;
	readonly at: number;
	/** The view's request, when it reached origin (absent for an edge hit). Added beyond §2.6: an
	 *  owner finds its chain's decisions by it. */
	readonly request?: Request;
	/** An edge hit's request id (`og-rid`) and logged `og-vid`. Added beyond §2.6, for exposure ids
	 *  and identities of views no session saw. */
	readonly chain?: string;
	readonly vid?: string;
}

/** How a shared cache derives one vary's value from the request alone (§2.2). */
export type EdgeSource =
	| { readonly cookie: string }
	| { readonly header: string }
	| { readonly cookie: string; readonly entry: string; readonly revision: number }
	| {
			readonly pure: { readonly kind: string } & Readonly<Record<string, unknown>>;
			readonly key: { readonly cookie: string; readonly mint?: { readonly days: number } };
	  };

/** What carries a vary, whatever its value (#86). */
export interface Carrier {
	readonly hop?: true;
	readonly edge?: readonly EdgeSource[];
}

/** One Set-Cookie line an owner's state needs at the answer (§2.4). */
export interface PersistLine {
	name: string;
	value: string;
	maxAge: number;
	httpOnly: boolean;
	sameSite: 'lax' | 'strict' | 'none';
	path?: string;
	why: string;
}

/** A request's read set so far (§2.2). */
export interface Reads {
	readonly varies: ReadonlyMap<string, string | null>;
	readonly perVisitor: string | null;
}

/** A vary owner (§2.2): the whole authority for its family of varies. */
export interface VaryOwner {
	readonly prefix: string;
	readonly cookies?: readonly string[];
	recompute?(request: Request, name: string): string | undefined | Promise<string | undefined>;
	carrier?(name: string): Carrier | undefined;
	changesAt?(name: string, value: string): number | undefined;
	inputs?(
		name: string,
		value: string
	):
		| {
				cookies?: Readonly<Record<string, string>>;
				headers?: Readonly<Record<string, string>>;
		  }
		| undefined;
	readonly bypass?: readonly string[];
	persist?(request: Request): readonly PersistLine[];
	viewed?(view: View, varies: ReadonlyMap<string, string | null>): void;
	wire?(app: ServerApp, owner: Scope): void;
}

/** The part of core's plugin app (`ogygia/plugin` `ServerApp`) flags calls. */
export interface ServerApp {
	/** The visitor of `request`'s chain, unobserved. */
	visitor(request: Request): Visitor | undefined;
	/** Core's browser id (`og-vid`), unobserved; minted on first ask where the mint rule holds. */
	browserId(request: Request): string | undefined;
	/** The chain `request` belongs to. */
	requestOrigin(request: Request): {
		root: Request;
		kind: 'self' | 'forward' | 'stranger';
		/** The chain id: the edge's `og-rid` when the edge proof holds, else core's (§15.4). Added
		 *  beyond §2.2. */
		id: string;
	};
	/** Notes a vary into the read set of `request` and every set around it. */
	vary(request: Request, name: string, value?: string): void;
	/** The read set of `request` so far. */
	reads(request: Request): Reads;
	/** An owner learned that these varies' values may have changed: every vary store evicts the
	 *  leaves tagged with them, and every edge copy is purged by vary tag (§2.5 line 5; the
	 *  postrender spec's vary store section). */
	varyChanged(owner: VaryOwner, names: readonly string[]): Promise<void>;
	/** The Kit event of a request's root. */
	eventOf(request: Request): RequestEvent | undefined;
	/** `work` with no read noted anywhere. */
	unobserved<T>(work: () => T): T;
	/** An owner's state changed after `persist` ran for this answer (`state_after_answer`). */
	lateState(request: Request, owner: VaryOwner, what: string): void;
	/** The request's owner (core's `request_scope`): closed when its answer ends. */
	requestScope(request: Request): Scope;
	/** Keeps the process alive for `work` past the response (the platform's `waitUntil`). */
	keepAlive(work: Promise<unknown>): void;
	/** Kit's `building`: the process is prerendering. */
	building(): boolean;
}

const OWNERS = new WeakMap<VaryOwnerHandle, VaryOwner>();

/** A plugin's opaque handle for `owner` (`ogygia/plugin`'s `ownerHandle`). */
export function ownerHandle(owner: VaryOwner): VaryOwnerHandle {
	const handle: VaryOwnerHandle = Object.freeze({ [OWNER]: true as const, prefix: owner.prefix });
	OWNERS.set(handle, owner);
	return handle;
}

/** The owner behind a handle: core's side of `ownerHandle`. */
export function owner_of(handle: VaryOwnerHandle): VaryOwner | undefined {
	return OWNERS.get(handle);
}
