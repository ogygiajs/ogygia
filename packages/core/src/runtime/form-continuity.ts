import { createRun } from '@ogygia/machine';
import { lru } from '@ogygia/machine';
import { element_address, resolve_address } from './interaction.ts';
import { OGYGIA_NO_KEEP } from '../wire-markup.ts';

const VALUE_SELECTOR = 'input, textarea, select';
const MAX_PAGES = 20;

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

type Kept =
	| { by: 'value'; value: string }
	| { by: 'checked'; checked: boolean }
	| { by: 'options'; values: string[] };

type FieldRec = {
	region: string;
	addr: number[];
	tag: string;
	type: string;
	kept: Kept;
};

const store = lru<string, FieldRec[]>({ name: 'form continuity', max: MAX_PAGES });

const RESTORE_WINDOW_MS = 5000;

const restore_window = createRun(
	$machine<{ idle: {}; open: {} }>()({
		name: 'form-restore',
		initial: 'idle',
		steps: { idle: ['open'], open: ['idle'] },
		after: { open: { ms: RESTORE_WINDOW_MS, to: 'idle' } }
	})
);

function close_restore(): void {
	if (restore_window.kind === 'open') restore_window.go('idle');
}

const TYPED_INPUTS: ReadonlySet<string> = new Set([
	'text',
	'search',
	'email',
	'url',
	'tel',
	'number',
	'range',
	'color',
	'date',
	'datetime-local',
	'month',
	'week',
	'time'
]);

function given_back_by(f: Element): Kept['by'] | null {
	if (f.tagName === 'TEXTAREA') return 'value';
	if (f.tagName === 'SELECT') return 'options';
	if (f.tagName !== 'INPUT') return null;
	const type = (f as HTMLInputElement).type;
	if (type === 'checkbox' || type === 'radio') return 'checked';
	return TYPED_INPUTS.has(type) ? 'value' : null;
}

function selected_by_default(s: HTMLSelectElement): number {
	const options = s.options;
	let picked = -1;
	for (let i = 0; i < options.length; i++) if (options[i]!.defaultSelected) picked = i;
	if (picked >= 0 || s.size > 1) return picked;
	for (let i = 0; i < options.length; i++) if (!options[i]!.matches(':disabled')) return i;
	return -1;
}

function selection_changed(s: HTMLSelectElement): boolean {
	const options = s.options;
	if (!s.multiple) return s.selectedIndex !== selected_by_default(s);
	for (let i = 0; i < options.length; i++)
		if (options[i]!.selected !== options[i]!.defaultSelected) return true;
	return false;
}

function selected_values(s: HTMLSelectElement): string[] {
	const values: string[] = [];
	for (const o of s.selectedOptions) values.push(o.value);
	return values;
}

function changed_kept(f: Field, by: Kept['by']): Kept | null {
	if (by === 'checked') {
		const box = f as HTMLInputElement;
		return box.checked === box.defaultChecked ? null : { by, checked: box.checked };
	}
	if (by === 'value') {
		const text = f as HTMLInputElement | HTMLTextAreaElement;
		return text.value === text.defaultValue ? null : { by, value: text.value };
	}
	const s = f as HTMLSelectElement;
	return selection_changed(s) ? { by, values: selected_values(s) } : null;
}

function give_back_options(s: HTMLSelectElement, values: string[]): boolean {
	if (s.multiple) {
		let changed = false;
		for (const o of s.options) {
			const want = values.includes(o.value);
			if (o.selected === want) continue;
			o.selected = want;
			changed = true;
		}
		return changed;
	}
	let at = -1;
	if (values.length) {
		for (let i = 0; i < s.options.length && at < 0; i++)
			if (s.options[i]!.value === values[0]) at = i;
		if (at < 0) return false;
	}
	if (s.selectedIndex === at) return false;
	s.selectedIndex = at;
	return true;
}

function give_back(f: Field, kept: Kept): boolean {
	if (kept.by === 'options') return give_back_options(f as HTMLSelectElement, kept.values);
	if (kept.by === 'checked') {
		const box = f as HTMLInputElement;
		if (box.checked === kept.checked) return false;
		box.checked = kept.checked;
		return true;
	}
	if (f.value === kept.value) return false;
	f.value = kept.value;
	return true;
}

const SECRET_AUTOFILL = /(^|\s)((off|current-password|new-password|one-time-code)(\s|$)|cc-)/;

function keepable(f: Field): boolean {
	if (f.closest(`[${OGYGIA_NO_KEEP}]`)) return false;
	const own = (f.getAttribute('autocomplete') ?? '').trim().toLowerCase();
	if (SECRET_AUTOFILL.test(own)) return false;
	const form = f.form;
	return own === 'on' || !form || !Element.prototype.matches.call(form, '[autocomplete=off i]');
}

function url_of(value: string | null): URL | null {
	if (!value) return null;
	try {
		return new URL(value, document.baseURI);
		// oxlint-disable-next-line ogygia/no-silent-failures -- not a URL; the name goes without it
	} catch {
		return null;
	}
}

function region_kind(region: Element): string {
	const entry = url_of(region.getAttribute('entry'));
	const endpoint = url_of(region.getAttribute('endpoint'));
	return `${entry ? entry.pathname : ''} ${endpoint ? `${endpoint.pathname}?${endpoint.searchParams.get('id') ?? ''}` : ''}`;
}

function region_names(regions: Iterable<Element>): Map<Element, string> {
	const copies = new Map<string, number>();
	const names = new Map<Element, string>();
	for (const region of regions) {
		const signature = region_kind(region);
		const n = copies.get(signature) ?? 0;
		copies.set(signature, n + 1);
		names.set(region, `${n} ${signature}`);
	}
	return names;
}

/**
 * Snapshot changed island fields in `root` under `page`, the page's document key (path and query,
 * `document-address.ts` `document_key`). Call BEFORE the body is swapped out.
 */
export function snapshot_forms(root: ParentNode, page: string): void {
	close_restore();
	const recs: FieldRec[] = [];
	for (const [region, name] of region_names(root.querySelectorAll('ogygia-region'))) {
		for (const el of region.querySelectorAll(VALUE_SELECTOR)) {
			const by = given_back_by(el);
			const f = el as Field;
			if (by === null || !keepable(f)) continue;
			const kept = changed_kept(f, by);
			if (kept === null) continue;
			const addr = element_address(region, el);
			if (!addr) continue;
			recs.push({ region: name, addr, tag: el.tagName, type: f.type, kept });
		}
	}
	if (recs.length) store.set(page, recs);
	else {
		store.delete(page);
	}
}

function apply_region(region: Element, name: string, recs: FieldRec[]): void {
	for (const r of recs) {
		if (r.region !== name) continue;
		const el = resolve_address(region, r.addr);
		if (!el || el.tagName !== r.tag) continue;
		const f = el as Field;
		if (f.type !== r.type || given_back_by(el) !== r.kept.by || !keepable(f)) continue;
		if (give_back(f, r.kept)) {
			f.dispatchEvent(new Event('input', { bubbles: true }));
			f.dispatchEvent(new Event('change', { bubbles: true }));
		}
	}
}

/**
 * Arm restoration for `page` (the document key of the page now on screen, where the navigation
 * landed) on the freshly-connected page. Restores already-hydrated islands immediately and hooks
 * `ogygia:hydrated` for those still waking, until the page is left or its restore window closes.
 */
export function arm_form_restore(page: string): void {
	close_restore();
	const recs = store.get(page);
	if (!recs) return;
	const read_names = () => region_names(document.querySelectorAll('ogygia-region'));
	let names = read_names();

	for (const [region, name] of names)
		if (region.hasAttribute('data-hydrated')) apply_region(region, name, recs);

	const on_hydrated = (e: Event) => {
		const region = e.target;
		if (!(region instanceof Element) || region.localName !== 'ogygia-region') return;
		if (!names.has(region)) names = read_names();
		const name = names.get(region);
		if (name !== undefined) apply_region(region, name, recs);
	};
	const on_answer = () => (names = read_names());
	restore_window.go('open');
	const open = restore_window.visit();
	open.listen(document, 'ogygia:hydrated', on_hydrated, true);
	open.listen(document, 'ogygia:server', on_answer, true);
}
