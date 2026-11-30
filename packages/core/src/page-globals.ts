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

/** What a restored shadow root still waits for until its host is in the page. It lives on the root,
 *  so the morph's copy of the host takes it along (runtime/morph.ts `carry_shadows`), and
 *  `__og_restore_adopt` applies it once the host is in. */
export interface RootWait {
	/** Sheets to adopt. */
	sheets: CSSStyleSheet[];
	/** `og-handoff="replace"`: the server's nodes directly in the root, removed at the component's
	 *  first write into it. */
	replace: Node[] | null;
	/** The host's `og-h` key, for its `ogygia:restored` event. */
	key: string;
}

/** A restored shadow root waiting for its host to go into the page, with the time it was first seen
 *  out. */
export type PendingShadow = ShadowRoot & { __og_pending?: RootWait; __og_out?: number };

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
	/** Shadow roots restored out of the page, each with its `RootWait`, in restore order. */
	__og_waiting?: PendingShadow[];
	/** The rules take the router's head deny as its chunk loads (runtime/rules.ts). */
	__og_head_deny?: (deny: (node: Element) => boolean) => void;
	/** The rules hear each parse of an answer or a page (runtime/html-sink.ts → runtime/rules.ts). */
	__og_parsed?: (parsed: DocumentFragment | Document) => void;
}
