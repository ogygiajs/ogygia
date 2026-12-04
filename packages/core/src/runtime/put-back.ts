import type { HeldLake } from './lakes.ts';

type Carry = {
	kept: ReadonlySet<Node>;
	active: Element | null;
	focus: Element | null;
	swaps: [Node, Node][];
};

function carry_field(from: Element, to: Element): void {
	if (from instanceof HTMLInputElement) {
		if (from.type === 'file' && from.files?.length) (to as HTMLInputElement).files = from.files;
	} else if (from instanceof HTMLOptionElement) {
		const option = to as HTMLOptionElement;
		if (option.selected !== from.selected) option.selected = from.selected;
	}
}

function attach_shadow(from: ShadowRoot, to: Element): void {
	try {
		const root = to.attachShadow({
			mode: 'open',
			delegatesFocus: from.delegatesFocus,
			serializable: from.serializable,
			clonable: from.clonable,
			slotAssignment: from.slotAssignment
		});
		root.append(...from.childNodes);
		root.adoptedStyleSheets = from.adoptedStyleSheets;
		// oxlint-disable-next-line ogygia/no-silent-failures -- a defined custom element attached its own closed shadow root to the copy as it was made: that root is the element's to fill
	} catch {}
}

function carry(from: Node, to: Node, c: Carry): void {
	if (from.nodeType !== 1) return;
	if (c.kept.has(from)) {
		c.swaps.push([to, from]);
		return;
	}
	const was = from as Element;
	const now = to as Element;
	if (was === c.active) c.focus = now;
	carry_field(was, now);
	if (was.shadowRoot && !now.shadowRoot) attach_shadow(was.shadowRoot, now);
	for (let a = was.firstChild, b = now.firstChild; a && b; a = a.nextSibling, b = b.nextSibling)
		carry(a, b, c);
}

const WATCHED: MutationObserverInit = {
	subtree: true,
	childList: true,
	attributes: true,
	attributeOldValue: true,
	characterData: true,
	characterDataOldValue: true
};

function taken(): void {}

/** Watch what a hydrate's attempts change in `region`, so a failed hydrate can undo it before it
 *  puts the server nodes back ({@link put_back}). The hydrate disconnects it as its attempts end. */
export function watch_attempts(region: Element): MutationObserver {
	// oxlint-disable-next-line ogygia/owned-effects -- lives only across one hydrate's attempts: the hydrate disconnects it in a finally as they end, and it never calls back (its records are taken)
	const seen = new MutationObserver(taken);
	seen.observe(region, WATCHED);
	return seen;
}

function undo(changed: readonly MutationRecord[]): void {
	for (let i = changed.length - 1; i >= 0; i--) {
		const r = changed[i]!;
		if (r.type === 'attributes') {
			const el = r.target as Element;
			if (r.oldValue === null) el.removeAttributeNS(r.attributeNamespace, r.attributeName!);
			else el.setAttributeNS(r.attributeNamespace, r.attributeName!, r.oldValue);
		} else if (r.type === 'characterData') r.target.nodeValue = r.oldValue;
		else {
			for (const n of r.addedNodes) if (n.parentNode === r.target) r.target.removeChild(n);
			const at = r.nextSibling?.parentNode === r.target ? r.nextSibling : null;
			for (const n of r.removedNodes) r.target.insertBefore(n, at);
		}
	}
}

/** The element that has the focus, inside open shadow roots too. */
export function focused(): Element | null {
	let at = document.activeElement;
	while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
	return at;
}

function within(region: Element, node: Node): boolean {
	for (let at: Node | null = node; at !== null;) {
		if (region.contains(at)) return true;
		const root = at.getRootNode();
		at = root instanceof ShadowRoot ? root.host : null;
	}
	return false;
}

/**
 * Put a failed hydrate's region back to its server nodes, as copies, once what its attempts
 * `changed` in them (a text, an attribute, a node, as {@link watch_attempts} saw) is undone: the
 * nodes themselves were
 * walked by the hydrate, and keep the handlers it attached to them, so a click on them (or a held
 * click replayed onto them) would run the failed component's code. What the visitor did to them
 * comes over to each copy at the same place: typed values and ticks (half ticks too) with the copy
 * itself, chosen options and files, each open shadow root's content and options, and the focus
 * (`active`, inside an open shadow root too, read with {@link focused} before the hydrate's first
 * attempt, which can take the nodes out as it fails) with its selection. The lakes it `held`
 * (which the hydrate never adopts) go back as they are. A closed shadow root's content cannot be
 * read, so its host comes back without it, and an iframe in the markup loads again.
 */
export function put_back(
	region: Element,
	server: readonly Node[],
	held: readonly HeldLake[] | null,
	active: Element | null,
	changed: readonly MutationRecord[]
): void {
	undo(changed);
	const kept = new Set<Node>();
	for (const h of held ?? []) kept.add(h.lake);
	const c: Carry = { kept, active, focus: null, swaps: [] };
	const copy = server.map((node) => {
		const to = node.cloneNode(true);
		carry(node, to, c);
		return to;
	});
	for (const [to, from] of c.swaps) {
		const at = copy.indexOf(to);
		if (at >= 0) copy[at] = from;
		else to.parentNode?.replaceChild(from, to);
	}
	region.replaceChildren(...copy);
	const focus = (c.focus ??
		(active && within(region, active) && focused() !== active
			? active
			: null)) as HTMLElement | null;
	if (!focus) return;
	focus.focus({ preventScroll: true });
	if (
		(active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) &&
		active.selectionStart !== null &&
		active.selectionEnd !== null
	)
		(focus as HTMLInputElement).setSelectionRange(
			active.selectionStart,
			active.selectionEnd,
			active.selectionDirection ?? undefined
		);
}
