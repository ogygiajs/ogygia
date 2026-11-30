/**
 * The hooks separate bundles of one page hand each other through the window: the reshape restorer
 * (inlined as text, so it can import nothing), the runtime's router and morph, and the rules. Every
 * side reads and writes them through this one type, so a changed signature fails to compile on
 * both sides instead of drifting apart. A hook is called through `page_hook`, a datum read through
 * `page_data`.
 */

/** What the restorer recorded about one host. */
export interface RestoreLogEntry {
	kind: 'late' | 'mismatch' | 'sheet' | 'invalid' | 'handoff';
	host: string;
	t: number;
	diff?: string;
	/** `sheet`: the `og-shadow` key the page carries no sheet for. `handoff`: the `og-handoff`
	 *  value the restorer does not know. */
	key?: string;
	island?: string;
}

/** The observer of a `replace` root, armed from the moment the root holds the server's tree. */
export interface RootWatch {
	mo: MutationObserver;
	/** Nodes that are never the component's write: the restorer's, and those a listener added. */
	sent: Set<Node>;
	/** Judge records of the root: the first node added while the host is defined hands off. */
	take: (records: MutationRecord[]) => void;
}

/** What a restored shadow root still waits for until its host is in the page. The restorer's
 *  `__og_carry` moves it to the morph's copy of the host, in its place in `__og_waiting`, and
 *  `__og_restore_adopt` applies it once the host is in. */
export interface RootWait {
	/** The root it is for: the morph's copy's, once carried. */
	root: ShadowRoot;
	/** Sheets to adopt. */
	sheets: CSSStyleSheet[];
	/** `og-handoff="replace"`: the server's nodes directly in the root, removed at the component's
	 *  first write into it. */
	replace: Node[] | null;
	/** The host's `og-h` key, for its `ogygia:restored` event. */
	key: string;
	/** When the root was restored (`performance.now()`): a record still out of the page 30 s later
	 *  goes. */
	out: number;
	/** A `replace` root's observer, until the handoff. */
	watch?: RootWatch | null;
}

/** A restored shadow root, with its `RootWait` while it has one. */
export type PendingShadow = ShadowRoot & { __og_pending?: RootWait };

/** The page-wide hooks, each optional: the bundle that sets it may not be on the page. */
export interface PageGlobals {
	/** The rewrite restorer: restores a document, fragment or element; the count it restored. `lite`:
	 *  skip the walk into declarative shadow roots already in the page. */
	__og_restore?: (root: ParentNode, lite?: number) => number;
	/** Set while the page loads a restorer of its own (its document carried none): settles once
	 *  `__og_restore` is in, or failed to load. An answer read before then waits for it. */
	__og_restore_ready?: Promise<void>;
	/** The reshape restorer's second half: applies each waiting root's `RootWait` once its host is in
	 *  the page (sheets, the handoff, `ogygia:restored`). */
	__og_restore_adopt?: () => void;
	/** What the restorer recorded (the devtools and the beacon read it too). */
	__og_restore_log?: RestoreLogEntry[];
	/** The records of shadow roots restored out of the page, in restore order. */
	__og_waiting?: RootWait[];
	/** The nodes the render placed, one set per page: the restorer's Svelte children and the
	 *  morph's placements (runtime/ownership.ts `render_made`). */
	__og_rendered?: WeakSet<Node>;
	/** The restorer's copy of an open root the morph copies with its host (runtime/morph.ts `clone`):
	 *  for a root it restored that still waits, it builds the copy's root (declarative when the copy
	 *  is not defined), fills it with `clone` of each child, moves the root's `RootWait` to it, and
	 *  returns the copy's host, which may be a new element in `to`'s place. Else null: the morph
	 *  copies the root itself. */
	__og_carry?: (from: ShadowRoot, to: Element, clone: (node: Node) => Node) => Element | null;
	/** Which ogygia this page is on: each runtime's version, and a Kit page's app's
	 *  (runtime/disclose-version.ts; the compiler's Kit patch writes the same shape inline). */
	__ogygia?: { v: Set<string> };
	/** The rules take the router's head deny as its chunk loads (runtime/rules.ts). */
	__og_head_deny?: (deny: (node: Element) => boolean) => void;
	/** The rules hear each parse of an answer or a page (runtime/html-sink.ts → runtime/rules.ts). */
	__og_parsed?: (parsed: DocumentFragment | Document) => void;
	/** The rules hear a read of a key a shaped page seed left out (runtime/seeds.ts). */
	__og_unshipped_read?: (key: string) => void;
}

/** The names of `PageGlobals` that hold a function. */
export type PageHookName = {
	[K in keyof PageGlobals]-?: NonNullable<PageGlobals[K]> extends (...args: never[]) => unknown
		? K
		: never;
}[keyof PageGlobals];

/** The page hook `name`, or undefined while no bundle has set it. A page element is a property of
 *  the window too (its `id`, or the `name` of a form, img, embed or object):
 *  `<div id="__og_carry">` is never called. */
export function page_hook<K extends PageHookName>(name: K): PageGlobals[K] | undefined {
	const hook = (globalThis as PageGlobals)[name];
	return typeof hook === 'function' ? hook : undefined;
}

/** The page datum `name`: the window's own property when `is` takes it for the datum, else
 *  undefined. A page element of that name (`<div id="__og_rendered">`) is a property of the window
 *  too: a browser keeps it on the prototype chain, some DOMs (happy-dom) make it an own property,
 *  and an assignment wins over it in both. Only an own value of the datum's shape counts. */
export function page_data<K extends keyof PageGlobals>(
	name: K,
	is: (value: unknown) => boolean
): PageGlobals[K] | undefined {
	const value = {}.hasOwnProperty.call(globalThis, name)
		? (globalThis as PageGlobals)[name]
		: undefined;
	return is(value) ? value : undefined;
}

/** What an answer or a page built while the page loads its restorer waits for: the window's own
 *  `__og_restore_ready` when it is a thenable, else undefined. Any thenable: another script may
 *  swap `window.Promise` after the restorer's promise was written, and it is no `instanceof` the
 *  new one. */
export function restore_ready(): PromiseLike<void> | undefined {
	return page_data(
		'__og_restore_ready',
		(v) => typeof (v as PromiseLike<void> | null)?.then === 'function'
	);
}

/** What the restorer recorded on this page, as its readers take it (the report, the devtools, the
 *  beacon): always an array. */
export function restore_log(): RestoreLogEntry[] {
	return page_data('__og_restore_log', Array.isArray) ?? [];
}
