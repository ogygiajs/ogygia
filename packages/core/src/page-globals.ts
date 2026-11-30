/**
 * The hooks separate bundles of one page hand each other through the window: the reshape restorer
 * (inlined as text, so it can import nothing), the runtime's router and morph, and the rules. Every
 * side reads and writes them through this one type, so a changed signature fails to compile on
 * both sides instead of drifting apart. Types only: nothing here ships.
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

/** The `ogygia:restored` event the restorer dispatches on each host it restored: `host` is its
 *  `og-h` key, `root` the shadow root holding the server's tree. */
export type RestoredEvent = CustomEvent<{ host: string; root: ShadowRoot }>;

/** A shadow root whose sheets wait for it to go into the document. */
export type PendingShadow = ShadowRoot & { __og_pending?: CSSStyleSheet[] };

/** A root waiting to go in, with the time it was first seen out. */
export type WaitingShadow = ShadowRoot & { __og_out?: number };

/** The page-wide hooks, each optional: the bundle that sets it may not be on the page. */
export interface PageGlobals {
	/** The rewrite restorer: restores a document, fragment or element; the count it restored. `lite`:
	 *  skip the walk into declarative shadow roots already in the page. */
	__og_restore?: (root: ParentNode, lite?: number) => number;
	/** Set while the page loads a restorer of its own (its document carried none): settles once
	 *  `__og_restore` is in, or failed to load. An answer read before then waits for it. */
	__og_restore_ready?: Promise<void>;
	/** The reshape restorer's second half: adopts sheets into roots now in the document. */
	__og_restore_adopt?: () => void;
	/** What the restorer recorded (the devtools and the beacon read it too). */
	__og_restore_log?: RestoreLogEntry[];
	/** Shadow roots the restorer built while out of the document, waiting for their first sheets. */
	__og_init?: ShadowRoot[];
	/** Shadow roots with sheets to adopt once they are in the document. */
	__og_adopt?: { shadow: ShadowRoot; sheets: CSSStyleSheet[] }[];
	/** `ogygia:restored` events of hosts restored out of the document, dispatched once each host is in
	 *  it (`__og_restore_adopt`). */
	__og_restored?: RestoredEvent[];
	/** The rules take the router's head deny as its chunk loads (runtime/rules.ts). */
	__og_head_deny?: (deny: (node: Element) => boolean) => void;
	/** The rules hear each parse of an answer or a page (runtime/html-sink.ts → runtime/rules.ts). */
	__og_parsed?: (parsed: DocumentFragment | Document) => void;
}
