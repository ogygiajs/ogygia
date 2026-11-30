/**
 * THE RESTORER — the browser half of reversible transforms (./reversible.ts). An app's server
 * transform rendered each planned custom element (`og-h`) in scoped form: its rendered tree in the
 * host's light DOM, Svelte's children moved into `<slot>` wrappers inside it. This puts it back into
 * the form hydration and the component's runtime both expect:
 *
 *   1. stand-ins (`<og-as tag="a">`: tags the HTML parser would have restructured) become their real
 *      element, in place — a DOM operation, which no content-model rule applies to;
 *   2. for each planned host, innermost first: an open shadow root with the host's keyed sheets, the
 *      rendered tree moved into it (its `<slot>` wrappers become real slots), Svelte's children back
 *      in the light DOM in their original order and exactly as Svelte rendered them (attributes reset,
 *      trimmed or dropped text put back), the host's attributes back to Svelte's (except `og-keep`).
 *
 * The page stays painted the same throughout: the scoped form and the shadow form render alike, and
 * each host is restored in one task. It must run before anything reads the markup — before an island
 * snapshots or hydrates, before Kit starts, before a web-component runtime upgrades a host. So the
 * handle inlines it at the end of the document's body (`restore_with.toString()`: that function
 * is self-contained, no imports, no outer names; core's script-URL check is handed to it), and the
 * runtime calls it on a hole / lake answer before insertion and on an incoming page before a router
 * swap.
 *
 * A host that already has a shadow root when it is reached was upgraded first — the restore came
 * too late. The root is the component's own and is left to it; the light DOM still goes back to
 * Svelte's form, and the server's rendered copy is dropped (slotted beside the component's own
 * render it would show twice). It is reported (`ogygia:restore-late` on the host, the log, and
 * `restore_late` in every build). Answers are parsed inert (core's runtime/html-sink.ts, #382), so this is the
 * page-load case: a component runtime that upgraded first.
 */
import type {
	PageGlobals,
	PendingShadow,
	RestoredEvent,
	WaitingShadow
} from '@ogygia/core/plugin/client';
import { isScriptUrl } from '@ogygia/core/plugin/utils';

/** The restorer with core's script-URL check: what a module calls. */
export function restore(root: Document | DocumentFragment | Element, lite?: number): number {
	return restore_with(isScriptUrl, root, lite);
}

/* oxlint-disable ogygia/markup-from-vocabulary -- restore_with() ships as its own source (restore_with.toString()): it may name nothing outside itself, so it spells its markers */
/** The restorer itself, self-contained: the inline script ships its source and hands it the
 *  script-URL check's source beside it (src/pass.ts `RESTORER_SCRIPT`).
 *
 *  A host's root is handed to its component by the plan's `og-handoff`. `adopt` (or none): the
 *  component keeps the server's tree. `replace`: the server's tree is a placeholder; the first time
 *  the component writes into the root once it is upgraded (a write that adds a node the server did
 *  not send, heard while the host is `:defined`), the nodes the restore moved in from the render's
 *  tree go, in the same microtask, so before paint. The sheets and anything else added stay. One
 *  observer per replace root, gone at the handoff. A late host ignores it; another value is adopt,
 *  logged (`handoff`).
 *
 *  Once every host of the call is restored, each restored host (not a late or invalid one) hears
 *  `ogygia:restored` (bubbles, composed; `detail: { host, root }`, `host` its `og-h` key), in
 *  restore order: its root holds the server's tree and sheets, its light DOM and attributes are
 *  Svelte's again. A restore out of the page queues them for `restore_adopt()`. */
export function restore_with(
	is_script_url: (value: string) => boolean,
	root: Document | DocumentFragment | Element,
	lite?: number
): number {
	const doc: Document = (root as Node).ownerDocument ?? (root as Document);
	const head = document.head;
	const W = window as PageGlobals & {
		__og_sheets?: Map<string, { sheet: CSSStyleSheet | null; css: string }>;
		__og_class_watch?: { mo: MutationObserver; hosts: Set<Element> };
		__og_rendered?: WeakSet<Node>;
		__og_inert?: Document;
	};
	const sheets = (W.__og_sheets ??= new Map());
	// (a DOM without `CSS.escape` — jsdom — gets a quote-safe escape for the attribute selectors)
	const esc = (s: string) =>
		typeof CSS !== 'undefined' && CSS.escape
			? CSS.escape(s)
			: s.split('\\').join('\\\\').split('"').join('\\"');
	// A constructed sheet can only be adopted by a root in the document that made it: a root made in
	// an answer's inert fragment (or an incoming page's parsed document) adopts once its host is in
	// the page — `restore_adopt()`, called right after the insertion, in the same task.
	const live = doc === document;
	let restored = 0;

	/**
	 * A KIT-HYDRATED page (csr=true) is hydrated by Kit's own start, which ogygia does not run — so
	 * the island hydrate's put-back of a component's class tokens (runtime/host-classes.ts) never
	 * runs there. Instead each restored custom element is watched once: Kit's hydrate writes its
	 * `class` whole, to exactly Svelte's tokens; the first write that leaves exactly those gets back
	 * every token it dropped (the component's, the render's `sc-*`), read from the value just before
	 * that write. A component only ever adds and removes its own tokens, so no later state of the
	 * host equals Svelte's alone. One observer for all of them; a host leaves the watch at that
	 * write, or when it leaves the document (Kit dropped it and mounted another: no write is coming;
	 * a host moved in one task is back in by the time the observer hears of it), and the observer
	 * goes when the last one has.
	 */
	const watch_classes =
		live && document.querySelector('meta[name="ogygia-csr"][content="true"]') !== null;
	const watch = (el: Element) => {
		let w = W.__og_class_watch;
		if (!w) {
			const hosts = new Set<Element>();
			// oxlint-disable-next-line ogygia/owned-effects -- one class watch for the document (self-contained: the handle inlines this function, no scope reaches it); it disconnects itself once no host is left
			const mo = new MutationObserver((records) => {
				let removed = false;
				for (let i = 0; i < records.length; i++) {
					if (records[i].type === 'childList') {
						if (records[i].removedNodes.length) removed = true;
						continue;
					}
					const host = records[i].target as Element & { __og_svelte_class?: string };
					if (!hosts.has(host)) continue;
					// this record's NEW value: the next record's old value for the same host, else the current one
					let now: string | null | undefined;
					for (let j = i + 1; j < records.length && now === undefined; j++)
						if (records[j].target === host && records[j].type === 'attributes')
							now = records[j].oldValue;
					if (now === undefined) now = host.getAttribute('class');
					if ((now ?? '') !== host.__og_svelte_class) continue;
					hosts.delete(host);
					const own = new Set((now ?? '').split(' '));
					for (const t of (records[i].oldValue ?? '').split(' '))
						if (t && !own.has(t)) host.classList.add(t);
				}
				// (a host moved in one task is back in: only one out of the document now has left it)
				if (removed) for (const host of hosts) if (!host.isConnected) hosts.delete(host);
				if (hosts.size === 0) {
					mo.disconnect();
					W.__og_class_watch = undefined;
				}
			});
			// what leaves the document, anywhere: a watched host can go with any ancestor
			mo.observe(document, { childList: true, subtree: true });
			w = W.__og_class_watch = { mo, hosts };
		}
		w.hosts.add(el);
		w.mo.observe(el, { attributes: true, attributeFilter: ['class'], attributeOldValue: true });
	};

	// 0. head assets an answer carries (`data-og-head`): into the page's head once per key
	const from: ParentNode | null = root === document ? document.body : (root as ParentNode);
	if (from && 'querySelectorAll' in from) {
		for (const el of Array.from(from.querySelectorAll('[data-og-head],style[data-og-stand-ins]'))) {
			const key = el.getAttribute('data-og-head');
			const sel = key === null ? 'style[data-og-stand-ins]' : `[data-og-head="${esc(key)}"]`;
			if (head.querySelector(sel)) el.remove();
			else head.appendChild(el);
		}
	}

	const sheet_for = (key: string): { sheet: CSSStyleSheet | null; css: string } | null => {
		const have = sheets.get(key);
		if (have) return have;
		const sel = `:is(template,style)[data-og-head="${esc(key)}"]`;
		// (an incoming page carries its sheets in its own head until the swap)
		const tpl = ((doc !== document && doc.head?.querySelector(sel)) ||
			head.querySelector(sel) ||
			doc.querySelector(sel)) as HTMLTemplateElement | null;
		if (!tpl) return null;
		const css = (tpl.content ?? tpl).textContent ?? '';
		let sheet: CSSStyleSheet | null = null;
		try {
			sheet = new CSSStyleSheet();
			sheet.replaceSync(css);
			// oxlint-disable-next-line ogygia/no-silent-failures -- no constructable stylesheets: a <style> per root
		} catch {
			sheet = null;
		}
		const made = { sheet, css };
		sheets.set(key, made);
		return made;
	};

	/** Attributes back to Svelte's. A custom element's `class` has two owners — Svelte, and the
	 *  component, which may put state on its own host — so there it becomes Svelte's tokens PLUS the
	 *  ones the render added, and Svelte's are recorded on the element (`__og_svelte_class`): the
	 *  island's hydrate puts the component's back after Svelte writes `class` whole
	 *  (runtime/host-classes.ts). Unless the render kept `class` as its own (`og-keep`). */
	/** An attribute the reset never sets, whatever `og-r` says: a handler, an inline document, a
	 *  script URL. `og-r` is an attribute like any other, so markup a sanitizer let through (it keeps
	 *  unknown attributes) must not become script here. test/browser/restore.test.ts › "a host’s
	 *  attribute reset …". */
	const unsafe_attr = (el: Element, name: string, value: string): boolean => {
		const n = name.toLowerCase();
		// (a handler is an `on…` name the element has an event-handler property for: `onclick`, not a
		// component's own `online` or `once`)
		if ((n.startsWith('on') && n in el) || n === 'srcdoc') return true;
		return is_script_url(value);
	};
	const reset = (el: Element) => {
		const r = el.getAttribute('og-r');
		const custom =
			el.localName.indexOf('-') !== -1 &&
			` ${el.getAttribute('og-keep') ?? ''} `.indexOf(' class ') === -1;
		let svelte_class: string | null | undefined;
		if (r) {
			try {
				const diff = JSON.parse(r) as Record<string, string | null>;
				for (const name in diff) {
					const v = diff[name];
					if (custom && name === 'class') {
						svelte_class = v;
						const own = new Set((v ?? '').split(' '));
						const theirs = [v ?? ''];
						for (const t of Array.from(el.classList)) if (!own.has(t)) theirs.push(t);
						const merged = theirs.join(' ').trim();
						if (merged) el.setAttribute('class', merged);
						else el.removeAttribute('class');
					} else if (v === null) el.removeAttribute(name);
					// (never script: no handler, no srcdoc, no script URL; test/browser/restore.test.ts)
					else if (!unsafe_attr(el, name, v)) el.setAttribute(name, v);
				}
				// oxlint-disable-next-line ogygia/no-silent-failures -- a mangled diff: the attributes are left as served
			} catch {}
		}
		// (no class in the diff: the render left it as Svelte's)
		if (custom) {
			(el as Element & { __og_svelte_class?: string }).__og_svelte_class =
				svelte_class === undefined ? (el.getAttribute('class') ?? '') : (svelte_class ?? '');
			if (watch_classes) watch(el);
		}
		el.removeAttribute('og-r');
	};

	/** A mark's original text (`<!--og-c K.i t "…"-->`, `<!--og-t K.n "…"-->`), or undefined. */
	const original = (data: string): string | undefined => {
		const q = data.indexOf(' "');
		if (q === -1) return undefined;
		try {
			return JSON.parse(data.slice(q + 1)) as string;
			// oxlint-disable-next-line ogygia/no-silent-failures -- a comment that only looks like a mark carries no original
		} catch {
			return undefined;
		}
	};

	/** Put back the text after a text mark (trimmed, or dropped: then a new node), then drop the mark. */
	const fix_text = (mark: Comment) => {
		const was = original(mark.data);
		if (was !== undefined) {
			const next = mark.nextSibling;
			if (next && next.nodeType === 3) (next as Text).data = was;
			else mark.parentNode!.insertBefore(doc.createTextNode(was), next);
		}
		const node = mark.nextSibling;
		mark.remove();
		return node;
	};

	const comments = (under: Node, prefix: string): Comment[] => {
		const out: Comment[] = [];
		const walk = doc.createTreeWalker(under, 128 /* SHOW_COMMENT */);
		for (let n = walk.nextNode(); n; n = walk.nextNode())
			if ((n as Comment).data.startsWith(prefix)) out.push(n as Comment);
		return out;
	};

	const unmark = (host: Element, k: string) => {
		const tag = `${k}.`;
		for (const el of Array.from(host.querySelectorAll('[og-c]')))
			if (el.getAttribute('og-c')!.startsWith(tag)) {
				el.removeAttribute('og-c');
				el.removeAttribute('og-r');
			}
		for (const mark of comments(host, `og-c ${tag}`)) mark.remove();
		for (const mark of comments(host, `og-t ${tag}`)) mark.remove();
		for (const name of ['og-h', 'og-shadow', 'og-keep', 'og-handoff', 'og-r'])
			host.removeAttribute(name);
	};

	// Only the tags the server pass writes as stand-ins (./reversible.ts `implied_close`, kept
	// equal by test/browser/restore.test.ts › "the restorer swaps back every tag …"), no on*
	// attributes: test/browser/restore.test.ts › "a stand-in becomes only a tag the server pass …".
	const STAND_IN_TAGS = new Set(
		`a nobr button form li dd dt option optgroup td th tr address article aside blockquote center details dialog dir div dl fieldset figcaption figure footer header hgroup main menu nav ol p search section summary ul h1 h2 h3 h4 h5 h6 pre listing table hr xmp plaintext`.split(
			' '
		)
	);
	const swap_stand_ins = (under: ParentNode) => {
		const list = Array.from(under.querySelectorAll('og-as'));
		for (let x = list.length - 1; x >= 0; x--) {
			const as = list[x];
			const tag = (as.getAttribute('tag') || '').toLowerCase();
			if (!STAND_IN_TAGS.has(tag)) continue;
			const real = doc.createElement(tag);
			for (const a of Array.from(as.attributes))
				if (a.name !== 'tag' && !a.name.toLowerCase().startsWith('on'))
					real.setAttributeNode(a.cloneNode() as Attr);
			while (as.firstChild) real.appendChild(as.firstChild);
			as.replaceWith(real);
		}
	};

	// dev: each planned host's original children (the server sends them only in dev), to compare each
	// restored host against — the transform is judged on what hydration will actually see
	let check: Record<string, string> | null = null;
	for (const check_el of Array.from(
		(root as ParentNode).querySelectorAll('script[type="application/ogygia-restore-check"]')
	)) {
		try {
			check = Object.assign(check ?? {}, JSON.parse(check_el.textContent || '{}'));
			// oxlint-disable-next-line ogygia/no-silent-failures -- a check that does not parse checks nothing; the restore itself goes on
		} catch {
			check ??= null;
		}
		check_el.remove();
	}
	/** The first difference between Svelte's children and the restored ones (node types, tags, text,
	 *  comments, attributes — a web-component host may carry more than Svelte's: `og-keep`), or null. */
	const differ = (want: Node, got: Node, path: string): string | null => {
		const a = want.childNodes;
		const b = got.childNodes;
		for (let i = 0; i < Math.max(a.length, b.length); i++) {
			const x = a[i];
			const y = b[i];
			const here = `${path} > [${i}]`;
			if (!x || !y)
				return `${here}: Svelte has ${x ? describe(x) : 'nothing'}, the restored markup has ${y ? describe(y) : 'nothing'}`;
			if (x.nodeType !== y.nodeType || x.nodeName !== y.nodeName)
				return `${here}: Svelte has ${describe(x)}, the restored markup has ${describe(y)}`;
			if (x.nodeType === 3 || x.nodeType === 8) {
				if ((x as CharacterData).data !== (y as CharacterData).data)
					return `${here}: Svelte has ${describe(x)}, the restored markup has ${describe(y)}`;
				continue;
			}
			if (x.nodeType !== 1) continue;
			const ex = x as Element;
			const ey = y as Element;
			// A web-component host may carry more than Svelte gave it: extra attributes, and class
			// tokens its own component adds to its host (a theme, a position) — Svelte's tokens must all
			// be there. A plain element compares exactly.
			const custom = ex.localName.indexOf('-') !== -1;
			for (const attr of Array.from(ex.attributes)) {
				if (
					custom && attr.name === 'class'
						? within(attr.value, ey.getAttribute('class'))
						: norm(attr.name, attr.value) === norm(attr.name, ey.getAttribute(attr.name))
				)
					continue;
				return `${here} <${ex.localName}>: Svelte has ${attr.name}="${attr.value}", the restored markup has ${ey.hasAttribute(attr.name) ? `"${ey.getAttribute(attr.name)}"` : 'none'}`;
			}
			if (!custom)
				for (const attr of Array.from(ey.attributes))
					if (!ex.hasAttribute(attr.name) && norm(attr.name, attr.value) !== null)
						return `${here} <${ex.localName}>: the restored markup adds ${attr.name}="${attr.value}"`;
			const deeper = differ(x, y, `${here} <${ex.localName}>`);
			if (deeper) return deeper;
		}
		return null;
	};
	/** An attribute as it matters, not as a serializer wrote it: `class` as its set of tokens, `style`
	 *  as its declarations, an empty value as absent (Svelte's hydration reads neither; a render's
	 *  serializer rewrites both). */
	const norm = (name: string, value: string | null): string | null => {
		if (value === null || value.trim() === '')
			return name === 'class' || name === 'style' ? null : value;
		if (name === 'class') return value.split(/\s+/).filter(Boolean).sort().join(' ');
		if (name === 'style')
			return value
				.split(';')
				.map((d) => {
					const c = d.indexOf(':');
					return c === -1
						? d.trim()
						: `${d.slice(0, c).trim().toLowerCase()}:${d
								.slice(c + 1)
								.trim()
								.replace(/\s+/g, ' ')}`;
				})
				.filter(Boolean)
				.join(';');
		return value;
	};
	/** Every class token of `want` is in `got`. */
	const within = (want: string, got: string | null): boolean => {
		const have = new Set((got ?? '').split(/\s+/));
		for (const t of want.split(/\s+/)) if (t && !have.has(t)) return false;
		return true;
	};
	const describe = (n: Node): string => {
		if (n.nodeType === 3) return `the text ${JSON.stringify((n as Text).data)}`;
		if (n.nodeType === 8) return `the comment <!--${(n as Comment).data}-->`;
		return `<${(n as Element).localName}>`;
	};
	const verify = (host: Element, k: string) => {
		const want = check?.[k];
		if (want === undefined) return;
		const tpl = doc.createElement('template');
		// oxlint-disable-next-line ogygia/html-sink -- inlined by `restore_with.toString()` (no imports): the page's own check record, parsed into an inert template, compared, never inserted
		tpl.innerHTML = want;
		const diff = differ(tpl.content, host, `<${host.localName}>`);
		if (!diff) return;
		// (recorded, never printed here: the runtime reports the log — runtime/restore-report.ts)
		host.dispatchEvent(
			new CustomEvent('ogygia:restore-mismatch', {
				bubbles: true,
				detail: { host: host.localName, diff }
			})
		);
		log('mismatch', host, diff);
	};

	/** What went wrong, kept for whoever reads it later (the devtools, the profiler's beacon): the
	 *  restorer runs while the page parses — before any listener of theirs exists. */
	const log = (
		kind: 'late' | 'mismatch' | 'sheet' | 'invalid' | 'handoff',
		host: Element,
		diff?: string,
		key?: string
	) => {
		const list = (W.__og_restore_log ??= []);
		if (list.length >= 50) return;
		if (
			key &&
			list.some(
				(e) => e.kind === kind && e.key === key && (kind === 'sheet' || e.host === host.localName)
			)
		)
			return;
		const island = host.closest('ogygia-region')?.getAttribute('data-og-fp') ?? undefined;
		list.push({
			kind,
			host: host.localName,
			// oxlint-disable-next-line ogygia/ports -- inlined as text by restore_with.toString() (no imports)
			t: Math.round(performance.now()),
			...(diff ? { diff: diff.slice(0, 300) } : {}),
			...(key ? { key } : {}),
			...(island ? { island } : {})
		});
	};

	// 1. stand-ins first: a Svelte child can be one (a block in the tree's `<p>`), and the children are
	//    found by their tags below
	// …in the root, and in every open shadow root already there (a declarative one the page shipped:
	// `querySelectorAll` never enters them), deeper roots after the ones holding them
	const scopes: ParentNode[] = [root as ParentNode];
	for (let q = lite ? 1 : 0; q < scopes.length; q++) {
		const walk = doc.createTreeWalker(scopes[q] as Node, 1 /* SHOW_ELEMENT */);
		for (let n = walk.nextNode(); n; n = walk.nextNode()) {
			const sr = (n as Element).shadowRoot;
			if (sr && sr.mode === 'open') scopes.push(sr);
		}
	}
	for (const scope of scopes) swap_stand_ins(scope);

	// 2. the planned hosts, innermost first (a deeper shadow root's hosts before its host's)
	const hosts: Element[] = [];
	for (const scope of scopes) hosts.push(...Array.from(scope.querySelectorAll('[og-h]')));
	const declarative = (served: HTMLElement): HTMLElement | null => {
		if (served.matches(':defined')) return null;
		const inert = (W.__og_inert ??= document.implementation.createHTMLDocument(''));
		const box = inert.createElement('div') as HTMLElement & {
			setHTMLUnsafe?: (html: string) => void;
		};
		// oxlint-disable-next-line ogygia/html-sink -- inlined by `restore_with.toString()` (no imports): a feature test, nothing parsed
		if (typeof box.setHTMLUnsafe !== 'function') return null;
		const name = served.localName;
		// oxlint-disable-next-line ogygia/html-sink -- inlined by `restore_with.toString()` (no imports): only the element's own name and an empty declarative root, in an inert document, never inserted as parsed
		box.setHTMLUnsafe(`<${name}><template shadowrootmode="open"></template></${name}>`);
		const made = box.firstElementChild as HTMLElement | null;
		if (
			!made ||
			box.childNodes.length !== 1 ||
			made.localName !== name ||
			made.childNodes.length !== 0 ||
			!made.shadowRoot ||
			made.shadowRoot.childNodes.length !== 0
		)
			return null;
		const fresh = doc.adoptNode(made);
		for (const a of Array.from(served.attributes)) fresh.setAttributeNode(a.cloneNode() as Attr);
		while (served.firstChild) fresh.appendChild(served.firstChild);
		served.replaceWith(fresh);
		return fresh;
	};
	const handoff_on_write = (host: Element, shadow: ShadowRoot, tree: Node[]) => {
		const sent = new Set(tree);
		// oxlint-disable-next-line ogygia/owned-effects -- one observer per replace root (self-contained: the handle inlines this function, no scope reaches it); it disconnects itself at the handoff
		const mo = new MutationObserver((records) => {
			if (!host.matches(':defined')) return;
			for (const r of records)
				for (const n of Array.from(r.addedNodes))
					if (!sent.has(n)) {
						mo.disconnect();
						for (const s of tree) if (s.parentNode === shadow) shadow.removeChild(s);
						return;
					}
		});
		mo.observe(shadow, { childList: true });
	};
	const done: RestoredEvent[] = [];
	for (let x = hosts.length - 1; x >= 0; x--) {
		const served = hosts[x] as HTMLElement;
		// Upgraded before the restore reached it (a component runtime ran first): the root its
		// constructor made is the component's, and it renders there. The light DOM still goes back to
		// Svelte's form below, and the server's rendered copy is dropped instead of moved into a root:
		// slotted beside the component's own render, it would show twice. Said, never silent.
		const late = served.shadowRoot !== null;
		const host = late ? served : (declarative(served) ?? served);
		const k = host.getAttribute('og-h')!;
		const keys = (host.getAttribute('og-shadow') ?? '').split(' ').filter(Boolean);
		let shadow: ShadowRoot | null = null;
		if (!late)
			try {
				shadow = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
			} catch {
				unmark(host, k);
				log('invalid', host);
				continue;
			}
		const registry = shadow as (ShadowRoot & { customElementRegistry?: unknown }) | null;
		if (live && registry?.customElementRegistry === null)
			(
				customElements as CustomElementRegistry & { initialize?: (root: Node) => void }
			).initialize?.(registry);
		if (late) {
			host.dispatchEvent(
				new CustomEvent('ogygia:restore-late', { bubbles: true, detail: { host: k } })
			);
			log('late', host);
		}
		// A root attached in a document without a browsing context (an answer's inert fragment, an
		// incoming page) gets no custom element registry, and keeps none after the insertion: nothing
		// inside it would upgrade. `restore_adopt()` initializes it once its host is in the page.
		if (shadow && !live) (W.__og_init ??= []).push(shadow);
		const own: CSSStyleSheet[] = [];
		// (a DOM without adoptable sheets — jsdom has the constructor but no adoptedStyleSheets — gets a
		// <style> per root, like a browser without constructable sheets)
		const adoptable = shadow !== null && Array.isArray(shadow.adoptedStyleSheets);
		if (shadow)
			for (const key of keys) {
				const s = sheet_for(key);
				if (!s) {
					log('sheet', host, undefined, key);
					continue;
				}
				if (s.sheet && adoptable) own.push(s.sheet);
				else {
					const style = doc.createElement('style');
					style.textContent = s.css;
					shadow.appendChild(style);
				}
			}
		if (shadow && own.length) {
			if (live) shadow.adoptedStyleSheets = [...shadow.adoptedStyleSheets, ...own];
			else {
				// (on the root too: a morph that copies the host carries it to the copy's root)
				(shadow as PendingShadow).__og_pending = own;
				(W.__og_adopt ??= []).push({ shadow, sheets: own });
			}
		}
		// Svelte's children, wherever the render put them: tagged elements, and the node after each
		// tag comment (a text node the render dropped comes back from the mark)
		const children: { i: number; node: Node }[] = [];
		const tag = `${k}.`;
		for (const el of Array.from(host.querySelectorAll('[og-c]'))) {
			const v = el.getAttribute('og-c')!;
			if (v.startsWith(tag)) children.push({ i: Number(v.slice(tag.length)), node: el });
		}
		for (const mark of comments(host, `og-c ${tag}`)) {
			const rest = mark.data.slice(5 + tag.length);
			const i = Number(rest.slice(0, rest.indexOf(' ') === -1 ? rest.length : rest.indexOf(' ')));
			const is_text = rest.indexOf(' t') !== -1;
			const node = is_text ? fix_text(mark) : mark.nextSibling;
			if (!is_text) mark.remove();
			if (node) children.push({ i, node });
		}
		children.sort((a, b) => a.i - b.i);
		const mine = new Set(children.map((c) => c.node));
		// everything else directly under the host is the rendered tree: into the root, or (late) gone
		const tree = Array.from(host.childNodes).filter((n) => !mine.has(n));
		for (const n of tree) {
			if (shadow) shadow.appendChild(n);
			else n.remove();
		}
		if (shadow) {
			const handoff = host.getAttribute('og-handoff');
			if (handoff === 'replace') handoff_on_write(host, shadow, tree);
			else if (handoff !== null && handoff !== 'adopt') log('handoff', host, undefined, handoff);
			done.push(
				new CustomEvent('ogygia:restored', {
					bubbles: true,
					composed: true,
					detail: { host: k, root: shadow }
				})
			);
		}
		// Svelte's children are the RENDER's (ownership.ts `render_made`): a later morph may remove one
		// the render stops producing; what the element's runtime adds beside them stays its own
		const made = (W.__og_rendered ??= new WeakSet());
		for (const c of children) {
			host.appendChild(c.node);
			made.add(c.node);
		}
		for (const c of children) {
			if (c.node.nodeType === 1) {
				const el = c.node as Element;
				reset(el);
				el.removeAttribute('og-c');
			}
		}
		// deeper text inside the children the render trimmed or dropped
		for (const mark of comments(host, `og-t ${tag}`)) fix_text(mark);
		reset(host);
		for (const name of ['og-h', 'og-shadow', 'og-keep', 'og-handoff']) host.removeAttribute(name);
		verify(host, k);
		if (!late) restored++;
	}
	if (live) for (const e of done) e.detail.root.host.dispatchEvent(e);
	else (W.__og_restored ??= []).push(...done);
	return restored;
}

/** Adopt the sheets of roots restored outside the page, now that their hosts are in it (after a hole
 *  answer's insertion or a router swap, in the same task: no paint in between). Each root is one of
 *  three: IN THE PAGE (adopted now); in a fragment not inserted yet (another hole's answer still
 *  waiting for its stylesheet: kept for the call after its insertion); or in ANOTHER DOCUMENT — the
 *  incoming page's parsed copy, where the swap left what it did not take (a morph kept the live
 *  host): dropped. That last one counts as connected (its document is its root), and adopting a page
 *  sheet into it throws — which stopped every root after it from getting its sheets. A fragment root
 *  still out after 30 s never goes in (a morph took a copy of it, the hole left): dropped. The
 *  `ogygia:restored` events of those restores follow their roots the same way: each is dispatched
 *  once its host is in the page, after every root has its sheets. */
export function restore_adopt(): void {
	const W = window as PageGlobals;
	// oxlint-disable-next-line ogygia/ports -- inlined as text by restore_adopt.toString() (no imports)
	const now = performance.now();
	const waiting = (root: WaitingShadow) => now - (root.__og_out ??= now) < 30_000;
	const where = (root: ShadowRoot): 'page' | 'later' | 'gone' => {
		if (root.host.isConnected) return root.host.ownerDocument === document ? 'page' : 'gone';
		return waiting(root) ? 'later' : 'gone';
	};
	// first: roots attached outside the page get the page's registry, so what is inside them upgrades
	// (a browser without scoped registries never nulls it, and has no `initialize`)
	const bare = W.__og_init;
	if (bare?.length) {
		const left: ShadowRoot[] = [];
		const ce = customElements as CustomElementRegistry & { initialize?: (root: Node) => void };
		for (const root of bare) {
			const at = where(root);
			if (at === 'later') left.push(root);
			else if (
				at === 'page' &&
				(root as ShadowRoot & { customElementRegistry?: unknown }).customElementRegistry === null
			)
				ce.initialize?.(root);
		}
		W.__og_init = left;
	}
	const list = W.__og_adopt;
	if (list?.length) {
		const left: { shadow: ShadowRoot; sheets: CSSStyleSheet[] }[] = [];
		for (const item of list) {
			const at = where(item.shadow);
			if (at === 'later') left.push(item);
			else if (at === 'page')
				try {
					item.shadow.adoptedStyleSheets = [...item.shadow.adoptedStyleSheets, ...item.sheets];
					// oxlint-disable-next-line ogygia/no-silent-failures -- a sheet this page cannot adopt; the other roots still get theirs
				} catch {}
		}
		W.__og_adopt = left;
	}
	const heard = W.__og_restored;
	if (!heard?.length) return;
	const later: RestoredEvent[] = [];
	const ready: RestoredEvent[] = [];
	for (const e of heard) {
		const at = where(e.detail.root);
		if (at === 'later') later.push(e);
		else if (at === 'page') ready.push(e);
	}
	W.__og_restored = later;
	for (const e of ready) e.detail.root.host.dispatchEvent(e);
}
