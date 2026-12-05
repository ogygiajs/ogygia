import type { HeldLake } from './lakes.ts';

type FieldState =
	| string
	| readonly boolean[]
	| { readonly value: string; readonly checked: boolean; readonly indeterminate: boolean };

/** Each field of a region, as it was before a hydrate's first attempt ({@link fields_of}). */
export type Fields = ReadonlyMap<Element, FieldState> | null;

type Carry = {
	kept: ReadonlySet<Node>;
	fields: Fields;
	active: Element | null;
	focus: Element | null;
	swaps: [Node, Node][];
};

/**
 * What the visitor, or the page, left in each field of `region` (its value, tick, half tick and
 * chosen options) before a hydrate's first attempt, read then: the attempts set them as properties
 * (a component's `value={...}`), which no observer sees, so a failed hydrate gives them back from
 * here ({@link put_back}). Null for a region with no field. Fields inside a shadow root are not
 * read (see {@link put_back}).
 */
export function fields_of(region: Element): Fields {
	const found = region.querySelectorAll('input, textarea, select');
	if (found.length === 0) return null;
	const fields = new Map<Element, FieldState>();
	for (const f of found)
		if (f.tagName === 'SELECT') {
			const options = (f as HTMLSelectElement).options;
			const chosen: boolean[] = [];
			for (let i = 0; i < options.length; i++) chosen.push(options[i]!.selected);
			fields.set(f, chosen);
		} else if (f.tagName === 'TEXTAREA') fields.set(f, (f as HTMLTextAreaElement).value);
		else {
			const input = f as HTMLInputElement;
			fields.set(f, {
				value: input.value,
				checked: input.checked,
				indeterminate: input.indeterminate
			});
		}
	return fields;
}

function carry_field(from: Element, to: Element, fields: Fields): void {
	const was = fields?.get(from);
	if (from instanceof HTMLInputElement) {
		const input = to as HTMLInputElement;
		if (from.type === 'file') {
			if (from.files?.length) input.files = from.files;
		} else if (typeof was === 'object' && 'value' in was) {
			if (input.value !== was.value) input.value = was.value;
			if (input.checked !== was.checked) input.checked = was.checked;
			if (input.indeterminate !== was.indeterminate) input.indeterminate = was.indeterminate;
		}
	} else if (from instanceof HTMLSelectElement && typeof was === 'object' && !('value' in was)) {
		const options = (to as HTMLSelectElement).options;
		for (let i = 0; i < options.length; i++) {
			const chosen = was[i] ?? false;
			if (options[i]!.selected !== chosen) options[i]!.selected = chosen;
		}
	} else if (from instanceof HTMLTextAreaElement && typeof was === 'string') {
		const area = to as HTMLTextAreaElement;
		if (area.value !== was) area.value = was;
	} else if (from instanceof HTMLOptionElement && !fields?.has(from.closest('select')!)) {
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
	carry_field(was, now, c.fields);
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
 * comes over to each copy at the same place: typed values, ticks (half ticks too) and chosen
 * options as each field was before the first attempt (`fields`, read with {@link fields_of}: the
 * attempts set them as properties, which `changed` does not hold), files, each open shadow root's
 * content and options, and the focus (`active`, inside an open shadow root too, read with
 * {@link focused} before the hydrate's first attempt, which can take the nodes out as it fails)
 * with its selection. The lakes it `held` (which the hydrate never adopts) go back as they are.
 *
 * What a copy cannot hold is lost: a closed shadow root's content (it cannot be read: its host
 * comes back without it), an iframe's page (it loads again), a canvas's drawing (blank), a video's
 * or audio's place and play (from the start), scroll positions inside the markup, and a custom
 * element's own inner state (the copy is a new instance, built again by its class). An open shadow
 * root's content comes back as the same nodes, moved to the copy, not copied: what the attempts
 * changed inside it (a text, an attribute, a field's value, tick or chosen options) stays as they
 * left it, since neither {@link watch_attempts} nor {@link fields_of} sees inside a shadow root.
 */
export function put_back(
	region: Element,
	server: readonly Node[],
	held: readonly HeldLake[] | null,
	active: Element | null,
	changed: readonly MutationRecord[],
	fields: Fields
): void {
	undo(changed);
	const kept = new Set<Node>();
	for (const h of held ?? []) kept.add(h.lake);
	const c: Carry = { kept, fields, active, focus: null, swaps: [] };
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
