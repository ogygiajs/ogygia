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
import type { PageGlobals, PendingShadow, RootWait } from '@ogygia/core/plugin/client';
import { isScriptUrl } from '@ogygia/core/plugin/utils';

/** The restorer with core's script-URL check: what a module calls. */
export function restore(
	root: Document | DocumentFragment | Element,
	lite?: number,
	count?: number
): number {
	return restore_with(isScriptUrl, restore_roots(), root, lite, count);
}

/** Apply the records of roots restored out of the page whose host is in it now
 *  (`RestoreRoots.adopt`). */
export function restore_adopt(): void {
	restore_roots().adopt();
}

/** What the restorer keeps for a page: its own state beside core's `PageGlobals`. */
export type RestorerGlobals = PageGlobals & {
	__og_sheets?: Map<string, { sheet: CSSStyleSheet | null; css: string; media: string | null }>;
	__og_class_watch?: { mo: MutationObserver; hosts: Set<Element> };
	__og_inert?: Document;
	/** The script that ran the page's last restore of the whole page: where the parser stood, so
	 *  what it parsed since comes after it, wherever other scripts appended nodes meanwhile. A later
	 *  chunk's restore (`lite`) reads only that: the mark and the following siblings of it and of
	 *  each ancestor, in document order. With no mark in the page (a restore no script ran, or one
	 *  inside a shadow root), or a mark inside a table (the parser may move what follows to before
	 *  the table), it reads the whole page. */
	__og_mark?: (Node | null)[];
	/** The one observer of every watched `replace` root: the record of each (held weakly, so a host
	 *  that leaves the page for good takes its root with it), the roots it observes (`live`), and how
	 *  many of those it still observes though they left the watch (`dead`); `kept`: how many `live`
	 *  held after it was last pruned (a root collected before its handoff is pruned once `live` has
	 *  doubled since). */
	__og_replace?: {
		mo: MutationObserver;
		roots: WeakMap<Node, RootWait>;
		live: WeakRef<Node>[];
		dead: number;
		kept: number;
	};
};

/** The restorer's roots for one page (`restore_roots`). */
export interface RestoreRoots {
	/** Where the restorer keeps what it shares across restores: `window` on a page. */
	g: RestorerGlobals;
	/** The datum `name` of `g`: its own property when `is` takes it for the datum, else made by
	 *  `make` in its place. A page element of that name (`<div id="__og_sheets">`) is a property of
	 *  the window too: a browser keeps it on the prototype chain, some DOMs (happy-dom) as its
	 *  own. */
	data: <K extends keyof RestorerGlobals>(
		name: K,
		is: (value: unknown) => boolean,
		make: () => NonNullable<RestorerGlobals[K]>
	) => NonNullable<RestorerGlobals[K]>;
	/** The page's document: a restore of it applies at once, its head takes an answer's sheets. */
	page: Document;
	/** A copy of a host that is not defined yet, with an empty declarative root, in its place; or
	 *  null (defined already, or no declarative roots in this engine). */
	declarative: (served: HTMLElement) => HTMLElement | null;
	/** Watch a `replace` root, from the moment it holds the server's tree. */
	arm: (rec: RootWait) => void;
	/** Apply restored roots' records: `recs`, or each waiting one whose host is in the page now. */
	adopt: (recs?: RootWait[]) => void;
}

/* oxlint-disable ogygia/markup-from-vocabulary -- restore_with() ships as its own source (restore_with.toString()): it may name nothing outside itself, so it spells its markers */
/** The restorer itself, self-contained: the inline script ships its source and hands it the
 *  script-URL check and its page's `restore_roots()` (src/pass.ts `RESTORER_SCRIPT`).
 *
 *  Each restored root (not a late or invalid host's) gets one `RootWait` record, on itself and
 *  (restored out of the page) in `__og_waiting`: the sheets to adopt, the server's nodes for
 *  `og-handoff="replace"` (watched at once), the key for `ogygia:restored`. A restore
 *  of the page applies them at the end; one outside it once the host is in the page (a morph that
 *  copies the host carries the record to the copy). See `restore_roots`. An `og-handoff` other
 *  than `adopt` or `replace` (an empty one too) is adopt, logged (`handoff`). */
export function restore_with(
	is_script_url: (value: string) => boolean,
	roots: RestoreRoots,
	root: Document | DocumentFragment | Element,
	lite?: number,
	count?: number
): number {
	const doc: Document = (root as Node).ownerDocument ?? (root as Document);
	const page = roots.page;
	const head = page.head;
	const W = roots.g;
	const words = (s: string | null | undefined): string[] =>
		(s ?? '').split(/[\t\n\f\r ]+/).filter(Boolean);
	const trim = (s: string): string => s.replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, '');
	const sheets = roots.data(
		'__og_sheets',
		(v) => v instanceof Map,
		() => new Map()
	);
	// (a DOM without `CSS.escape` — jsdom — gets a quote-safe escape for the attribute selectors)
	const named = (s: string) =>
		`[data-og-head="${
			typeof CSS !== 'undefined' && CSS.escape
				? CSS.escape(s)
				: s.split('\\').join('\\\\').split('"').join('\\"')
		}"]`;
	// A constructed sheet can only be adopted by a root in the document that made it: a root made in
	// an answer's inert fragment (or an incoming page's parsed document) adopts once its host is in
	// the page — `restore_adopt()`, called right after the insertion, in the same task.
	const live = doc === page;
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
		live && head.querySelector('meta[name="ogygia-csr"][content="true"]') !== null;
	const watch = (el: Element) => {
		const w = roots.data(
			'__og_class_watch',
			(v) => (v as { hosts?: unknown } | null)?.hosts instanceof Set,
			() => {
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
						const own = new Set(words(now));
						for (const t of words(records[i].oldValue)) if (!own.has(t)) host.classList.add(t);
					}
					// (a host moved in one task is back in: only one out of the document now has left it)
					if (removed) for (const host of hosts) if (!host.isConnected) hosts.delete(host);
					if (hosts.size === 0) {
						mo.disconnect();
						W.__og_class_watch = undefined;
					}
				});
				// what leaves the document, anywhere: a watched host can go with any ancestor
				mo.observe(page, { childList: true, subtree: true });
				return { mo, hosts };
			}
		);
		w.hosts.add(el);
		w.mo.observe(el, { attributes: true, attributeFilter: ['class'], attributeOldValue: true });
	};

	const from: ParentNode | null = root === page ? page.body : (root as ParentNode);
	const marks = roots.data('__og_mark', Array.isArray, () => []);
	const mark = marks[0];
	let parts: Node[] | null = null;
	if (
		lite &&
		root === page &&
		mark &&
		page.contains(mark) &&
		!mark.parentElement?.closest('table')
	) {
		parts = [mark];
		for (let a: Node | null = mark; a && a !== page; a = a.parentNode)
			for (let s = a.nextSibling; s; s = s.nextSibling) parts.push(s);
	}
	const find = (scope: ParentNode, sel: string): Element[] => {
		if (!parts || !(scope as Node).contains(parts[0]))
			return Array.from(scope.querySelectorAll(sel));
		const out: Element[] = [];
		for (const p of parts)
			if (p.nodeType === 1) {
				if ((p as Element).matches(sel)) out.push(p as Element);
				out.push(...Array.from((p as Element).querySelectorAll(sel)));
			}
		return out;
	};
	if (parts && count && find(page, '[og-h],og-as').length < count) parts = null;

	// 0. head assets an answer carries (`data-og-head`): into the page's head once per key
	const into = root === doc ? doc.head : head;
	if (from && 'querySelectorAll' in from) {
		for (const el of find(from, '[data-og-head],style[data-og-stand-ins]')) {
			if (el.parentNode === into) continue;
			const key = el.getAttribute('data-og-head');
			const sel = key === null ? 'style[data-og-stand-ins]' : named(key);
			if (into.querySelector(sel)) el.remove();
			else into.appendChild(el);
		}
	}

	const sheet_for = (
		key: string
	): { sheet: CSSStyleSheet | null; css: string; media: string | null } | null => {
		const have = sheets.get(key);
		if (have) return have;
		const sel = `template${named(key)},style${named(key)}`;
		// (an incoming page carries its sheets in its own head until the swap)
		const tpl = ((doc !== page && doc.head?.querySelector(sel)) ||
			head.querySelector(sel) ||
			doc.querySelector(sel)) as HTMLTemplateElement | null;
		if (!tpl) return null;
		const css = (tpl.content ?? tpl).textContent ?? '';
		const media = tpl.getAttribute('media');
		let sheet: CSSStyleSheet | null = null;
		try {
			sheet = new CSSStyleSheet(media ? { media } : undefined);
			sheet.replaceSync(css);
			// oxlint-disable-next-line ogygia/no-silent-failures -- no constructable stylesheets: a <style> per root
		} catch {
			sheet = null;
		}
		const made = { sheet, css, media };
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
			el.localName.indexOf('-') !== -1 && words(el.getAttribute('og-keep')).indexOf('class') === -1;
		let svelte_class: string | null | undefined;
		if (r) {
			try {
				const diff = JSON.parse(r) as Record<string, string | null>;
				for (const name in diff) {
					const v = diff[name];
					if (custom && name === 'class') {
						svelte_class = v;
						const own = new Set(words(v));
						const theirs = [v ?? ''];
						for (const t of Array.from(el.classList)) if (!own.has(t)) theirs.push(t);
						const merged = trim(theirs.join(' '));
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

	/** A page's own comments that read like marks, under each root a restore reads, as the page
	 *  wrote them again: each found before any changes, so each is unescaped once. */
	const unescape = (read: readonly [Node, string][]) => {
		const found = new Map<Comment, number>();
		for (const [under, k] of read)
			for (const c of comments(under, `og-e ${k} `))
				if (!found.has(c)) found.set(c, `og-e ${k} `.length);
		for (const [c, n] of found) c.data = c.data.slice(n);
	};

	const drop_marks = (host: Element) => {
		for (const name of ['og-h', 'og-shadow', 'og-keep', 'og-handoff', 'og-r'])
			host.removeAttribute(name);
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
		drop_marks(host);
	};

	// Only the tags the server pass writes as stand-ins (./reversible.ts `implied_close`, kept
	// equal by test/browser/restore.test.ts › "the restorer swaps back every tag …"), no on*
	// attributes: test/browser/restore.test.ts › "a stand-in becomes only a tag the server pass …".
	const STAND_IN_TAGS = new Set(
		`a nobr button form li dd dt option optgroup td th tr tbody thead tfoot caption colgroup col address article aside blockquote center details dialog dir div dl fieldset figcaption figure footer header hgroup main menu nav ol p search section summary ul h1 h2 h3 h4 h5 h6 pre listing table hr xmp plaintext`.split(
			' '
		)
	);
	const swap_stand_ins = (under: ParentNode) => {
		const list = find(under, 'og-as');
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
	for (const check_el of find(
		root as ParentNode,
		'script[type="application/ogygia-restore-check"]'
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
		if (value === null || trim(value) === '')
			return name === 'class' || name === 'style' ? null : value;
		if (name === 'class') return words(value).sort().join(' ');
		if (name === 'style')
			return value
				.split(';')
				.map((d) => {
					const c = d.indexOf(':');
					return c === -1
						? trim(d)
						: `${trim(d.slice(0, c)).toLowerCase()}:${trim(d.slice(c + 1)).replace(/[\t\n\f\r ]+/g, ' ')}`;
				})
				.filter(Boolean)
				.join(';');
		return value;
	};
	/** Every class token of `want` is in `got`. */
	const within = (want: string, got: string | null): boolean => {
		const have = new Set(words(got));
		for (const t of words(want)) if (!have.has(t)) return false;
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
		const list = roots.data('__og_restore_log', Array.isArray, () => []);
		if (list.length >= 50) return;
		if (
			key !== undefined &&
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
			...(key !== undefined ? { key } : {}),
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
	for (const scope of scopes) hosts.push(...find(scope, '[og-h]'));
	const waits: RootWait[] = [];
	const read: [Node, string][] = [];
	const checked: [Element, string][] = [];
	for (let x = hosts.length - 1; x >= 0; x--) {
		const served = hosts[x] as HTMLElement;
		// Upgraded before the restore reached it (a component runtime ran first): the root its
		// constructor made is the component's, and it renders there. The light DOM still goes back to
		// Svelte's form below, and the server's rendered copy is dropped instead of moved into a root:
		// slotted beside the component's own render, it would show twice. Said, never silent.
		const late = served.shadowRoot !== null;
		const host = late ? served : (roots.declarative(served) ?? served);
		const k = host.getAttribute('og-h')!;
		read.push([host, k]);
		const keys = words(host.getAttribute('og-shadow'));
		let shadow: ShadowRoot | null = null;
		if (!late)
			try {
				shadow = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
				read.push([shadow, k]);
			} catch {
				unmark(host, k);
				log('invalid', host);
				continue;
			}
		if (late) {
			host.dispatchEvent(
				new CustomEvent('ogygia:restore-late', { bubbles: true, detail: { host: k } })
			);
			log('late', host);
		}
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
					if (s.media) style.setAttribute('media', s.media);
					style.textContent = s.css;
					shadow.appendChild(style);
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
			if (handoff !== null && handoff !== 'adopt' && handoff !== 'replace')
				log('handoff', host, undefined, handoff);
			const rec: RootWait = {
				root: shadow,
				sheets: own,
				replace: handoff === 'replace' ? tree : null,
				key: k,
				// oxlint-disable-next-line ogygia/ports -- inlined as text by restore_with.toString() (no imports)
				out: performance.now()
			};
			(shadow as PendingShadow).__og_pending = rec;
			roots.arm(rec);
			waits.push(rec);
		}
		// Svelte's children are the RENDER's (ownership.ts `render_made`): a later morph may remove one
		// the render stops producing; what the element's runtime adds beside them stays its own
		const made = roots.data(
			'__og_rendered',
			(v) => v instanceof WeakSet,
			() => new WeakSet()
		);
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
		drop_marks(host);
		checked.push([host, k]);
		if (!late) restored++;
	}
	unescape(read);
	for (const [host, k] of checked) verify(host, k);
	if (root === page) marks[0] = page.currentScript;
	if (live) roots.adopt(waits);
	else roots.data('__og_waiting', Array.isArray, () => []).push(...waits);
	return restored;
}

/** The restorer's roots for one page: `g` keeps what it shares across restores (`window` on a page;
 *  a `.check()` run passes its own, so it leaves no trace), `page` is the document restores apply
 *  in. Self-contained like `restore_with`: the inline script ships its source too. Making one sets
 *  the page's `__og_carry` unless a function is there already.
 *
 *  `adopt` applies records: `recs` (a restore of the page itself), or each record in `__og_waiting`
 *  whose root's host is in the page now (after a hole answer's insertion or a router swap, in the
 *  same task: no paint in between). A record whose host is anywhere else (a fragment not inserted
 *  yet, the incoming page's parsed document, a morph that kept the live host) waits, in its place;
 *  30 s after its restore it goes. For each, in restore order: the page's registry if the root has
 *  none, then its sheets. Then the `replace` roots' pending records are judged (an element
 *  already defined upgraded as it went in, and its first write hands off now); then each host in
 *  turn hears `ogygia:restored` (bubbles, composed; `detail: { host, root }`, `host` its `og-h`
 *  key). What is added to a host's root while its own event is dispatched is its listener's, never
 *  the component's write, even when a listener defines the element or makes it render (a listener
 *  that wants the handoff makes it render after the event: `queueMicrotask`). What is added to
 *  another root during that event is judged for that root.
 *
 *  `arm` watches a `replace` root from the moment it holds the server's tree, out of the page too,
 *  with the page's one observer of replace roots (`__og_replace`: its records go to each root's
 *  record by their target, so the work grows with the roots, never their square): the first node
 *  added to it while the host is `:defined` removes the server's nodes still directly in it (in
 *  the observer's microtask, or at `adopt`, so before paint), the root leaves the watch (the
 *  observer stops with the last one, and observes again for the next), and the host hears
 *  `ogygia:handoff` (bubbles, composed; `detail: { host, root }`), once. Roots are held weakly:
 *  a root whose host left the page stays watched while it lives (put back, it still hands off)
 *  and goes with its host. An observer cannot stop observing one root, so once the roots that
 *  left the watch are as many as those in it, it observes the watched ones again, alone. No
 *  observer is made before the first `replace` root. The `__og_carry` it sets gives the morph's
 *  copy of a waiting host its root (declarative when the copy is not defined), copies of the
 *  children, the record (its `replace` nodes named by their copies) and the watch; the record
 *  keeps its place in `__og_waiting`. */
export function restore_roots(
	g: RestorerGlobals = window as RestorerGlobals,
	page: Document = document
): RestoreRoots {
	const data: RestoreRoots['data'] = (name, is, make) => {
		const value = {}.hasOwnProperty.call(g, name) && g[name];
		return is(value) ? (value as never) : (g[name] = make());
	};
	const declarative = (served: HTMLElement): HTMLElement | null => {
		// @why jsdom 27 to 30 throw matching `:defined` in a document with no window, where a parsed custom element is undefined (test: test/check-jsdom.test.ts › check() of a region restores its host under jsdom)
		try {
			if (served.matches(':defined')) return null;
			// oxlint-disable-next-line ogygia/no-silent-failures -- an engine that cannot tell: the host is in a windowless document, where it never upgraded
		} catch {}
		const inert = data(
			'__og_inert',
			(v) => (v as Node | null)?.nodeType === 9,
			() => document.implementation.createHTMLDocument('')
		);
		const box = inert.createElement('div') as HTMLElement & {
			setHTMLUnsafe?: (html: string) => void;
		};
		// oxlint-disable-next-line ogygia/html-sink -- inlined by `restore_roots.toString()` (no imports): a feature test, nothing parsed
		if (typeof box.setHTMLUnsafe !== 'function') return null;
		const name = served.localName;
		// oxlint-disable-next-line ogygia/html-sink -- inlined by `restore_roots.toString()` (no imports): only the element's own name and an empty declarative root, in an inert document, never inserted as parsed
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
		const fresh = served.ownerDocument.adoptNode(made);
		for (const a of Array.from(served.attributes)) fresh.setAttributeNode(a.cloneNode() as Attr);
		while (served.firstChild) fresh.appendChild(served.firstChild);
		served.replaceWith(fresh);
		return fresh;
	};
	const tell = (rec: RootWait, type: string) =>
		rec.root.host.dispatchEvent(
			new CustomEvent(type, {
				bubbles: true,
				composed: true,
				detail: { host: rec.key, root: rec.root }
			})
		);
	const watching = () => {
		const v = {}.hasOwnProperty.call(g, '__og_replace') && g.__og_replace;
		return v && v.roots instanceof WeakMap ? v : null;
	};
	const watch = () =>
		watching() ??
		(g.__og_replace = {
			// oxlint-disable-next-line ogygia/owned-effects -- the page's one observer of replace roots (self-contained: the handle inlines this function, no scope reaches it); it disconnects itself whenever no root is left to watch
			mo: new MutationObserver((records) => {
				const w = watch();
				judge(records);
				if (2 * w.dead < w.live.length) return;
				for (let r = w.mo.takeRecords(); r.length; r = w.mo.takeRecords()) judge(r);
				w.mo.disconnect();
				w.dead = 0;
				w.kept = (w.live = w.live.filter((ref) => {
					const root = ref.deref();
					if (!root || !w.roots.has(root)) return false;
					w.mo.observe(root, { childList: true });
					return true;
				})).length;
			}),
			roots: new WeakMap<Node, RootWait>(),
			live: [],
			dead: 0,
			kept: 0
		});
	const unwatch = (rec: RootWait, from: Node) => {
		const w = watching();
		rec.sent = null;
		if (w && w.roots.get(from) === rec && w.roots.delete(from)) w.dead++;
	};
	const judge = (records: MutationRecord[], own?: RootWait) => {
		const w = watch();
		for (const r of records) {
			const rec = w.roots.get(r.target);
			if (!rec?.sent) continue;
			const sent = rec.sent;
			const root = rec.root;
			if (rec === own) {
				for (const n of Array.from(r.addedNodes)) sent.add(n);
				continue;
			}
			// @why jsdom 27 to 30 throw matching `:defined` in a document with no window, where a parsed custom element is undefined (test: test/check-jsdom.test.ts › check() of a region restores its host under jsdom)
			try {
				if (!root.host.matches(':defined')) continue;
				// oxlint-disable-next-line ogygia/no-silent-failures -- an engine that cannot tell: the host is in a windowless document, where it never upgraded, so nothing it adds is its own
			} catch {
				continue;
			}
			for (const n of Array.from(r.addedNodes))
				if (!sent.has(n)) {
					unwatch(rec, root);
					for (const s of rec.replace!) if (s.parentNode === root) root.removeChild(s);
					rec.replace = null;
					tell(rec, 'ogygia:handoff');
					break;
				}
		}
	};
	const arm = (rec: RootWait) => {
		if (!rec.replace) return;
		const w = watch();
		rec.sent = new Set<Node>(Array.from(rec.root.childNodes));
		w.roots.set(rec.root, rec);
		if (w.live.length > 2 * w.kept + 8) w.kept = (w.live = w.live.filter((r) => r.deref())).length;
		w.live.push(new WeakRef(rec.root));
		w.mo.observe(rec.root, { childList: true });
	};
	const adopt = (recs?: RootWait[]) => {
		let ready = recs;
		if (!ready) {
			// oxlint-disable-next-line ogygia/ports -- inlined as text by restore_roots.toString() (no imports)
			const now = performance.now();
			const left: RootWait[] = [];
			ready = [];
			for (const rec of data('__og_waiting', Array.isArray, () => [])) {
				const host = rec.root.host;
				if (host.isConnected && host.ownerDocument === page) ready.push(rec);
				else if (now - rec.out < 30_000) left.push(rec);
				else {
					unwatch(rec, rec.root);
					(rec.root as PendingShadow).__og_pending = undefined;
				}
			}
			g.__og_waiting = left;
		}
		for (const rec of ready) {
			const root = rec.root;
			if (
				page === document &&
				(root as ShadowRoot & { customElementRegistry?: unknown }).customElementRegistry === null
			)
				(
					customElements as CustomElementRegistry & { initialize?: (root: Node) => void }
				).initialize?.(root);
			if (rec.sheets.length)
				try {
					root.adoptedStyleSheets = [...root.adoptedStyleSheets, ...rec.sheets];
					// oxlint-disable-next-line ogygia/no-silent-failures -- a sheet this page cannot adopt; the other roots still get theirs
				} catch {}
		}
		const pending = (own?: RootWait) => {
			const w = watching();
			if (w) judge(w.mo.takeRecords(), own);
		};
		pending();
		for (const rec of ready) {
			(rec.root as PendingShadow).__og_pending = undefined;
			tell(rec, 'ogygia:restored');
			pending(rec);
		}
	};
	const carry = (from: ShadowRoot, to: Element, clone: (node: Node) => Node): Element | null => {
		const rec = (from as PendingShadow).__og_pending;
		if (!rec) return null;
		(from as PendingShadow).__og_pending = undefined;
		unwatch(rec, from);
		const host = declarative(to as HTMLElement) ?? to;
		const root = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
		const copies = new Map<Node, Node>();
		for (const c of Array.from(from.childNodes)) {
			const d = clone(c);
			root.appendChild(d);
			copies.set(c, d);
		}
		if (rec.replace) rec.replace = rec.replace.flatMap((n) => copies.get(n) ?? []);
		rec.root = root;
		(root as PendingShadow).__og_pending = rec;
		arm(rec);
		return host;
	};
	if (typeof g.__og_carry !== 'function') g.__og_carry = carry;
	return { g, data, page, declarative, arm, adopt };
}
