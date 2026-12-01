import { plainFlights, STALE, type Stale } from '@ogygia/machine';
import { wire_loaders, wire_all } from 'ogygia:region';
import { import_again, import_dropped, import_known } from './import-again.ts';
import { browser_offline, GIVE_UP, next_try, WAIT_ONLINE } from './network.ts';
import {
	class_download_failure,
	class_give_up,
	class_given_up,
	give_up_class,
	note_class_download,
	type ClassFailure
} from '../class-downloads.ts';
export { page_value_reviver } from '../class-downloads.ts';
import { props_sidecar_of } from './sidecar.ts';
import { yield_task } from './schedule.ts';
import { runtime_session, type PageVisit } from './session.ts';
import { download, region_fetch } from '../policies.ts';
import { OgygiaError } from '../messages/core.ts';
import { OG_WIRE, OGYGIA_PROVIDE, OGYGIA_PROVIDE_PAGE } from '../wire-markup.ts';

const loaders = wire_loaders;
const paths = Object.keys(loaders);
const imports: ReadonlyMap<string, { load?: () => Promise<unknown> }> = new Map(
	paths.map((p) => [p, {}])
);
const loads = plainFlights({
	name: 'wire class',
	run: (path: string) => {
		const slot = imports.get(path)!;
		if (!slot.load) {
			const [load, file, base] = loaders[path]!;
			slot.load = import_again(load, undefined, file, base);
		}
		return yield_task().then(slot.load);
	},
	retry: download
});

function load(path: string): Promise<unknown> {
	if (!loaders[path]) return Promise.resolve();
	return loads.get(path).then(
		() => note_class_download(path, undefined),
		(failure: unknown) => note_class_download(path, failure)
	);
}

function scan(text: string | null | undefined, want: Set<string>): void {
	if (!text) return;
	for (const p of paths) if (!want.has(p) && text.indexOf(`"${p}#`) !== -1) want.add(p);
}

const doc_seeds = new WeakMap<Document, Set<string>>();
const page_seeds = new WeakMap<PageVisit, Set<string>>();

function scan_seeds(doc: Document): Set<string> {
	const want = new Set<string>();
	for (const s of doc.querySelectorAll(
		'script[type="application/ogygia-page"], script[type="application/ogygia-remote"]'
	))
		scan(s.textContent, want);
	return want;
}

function classes_in_seeds(doc: Document): Set<string> {
	let want = doc_seeds.get(doc);
	if (!want) doc_seeds.set(doc, (want = scan_seeds(doc)));
	return want;
}

function seed_classes_of(visit: PageVisit, doc: Document): Set<string> {
	let want = page_seeds.get(visit);
	if (!want) page_seeds.set(visit, (want = scan_seeds(doc)));
	return want;
}
const owed = new WeakMap<PageVisit | Document, Map<string, ClassFailure>>();
const said = new WeakMap<PageVisit, Set<string>>();

function owe(visit: PageVisit, want: Iterable<string>, to: PageVisit | Document = visit): void {
	for (const path of want) {
		const how = class_give_up(path, visit.scope);
		if (how === null || said.get(visit)?.has(path)) continue;
		let page = owed.get(to);
		if (!page) owed.set(to, (page = new Map()));
		page.set(path, how);
	}
}

/**
 * `visit` (a page) applied what it read: a navigation's page swapped in, a soft refresh of `doc`
 * applied (its seeds' classes are the page's from now on), or a region read its values. Says
 * `transportable_class_missing` for each class it read given up, once per page; a tab-wide
 * give-up is said by every page that reads the class, as a dropped one is by its own.
 */
export function page_applied(visit: PageVisit, doc?: Document): void {
	if (doc) {
		page_seeds.set(visit, classes_in_seeds(doc));
		const refreshed = owed.get(doc);
		owed.delete(doc);
		if (refreshed) owe(visit, refreshed.keys());
	}
	const page = owed.get(visit);
	owed.delete(visit);
	if (!page || visit.scope.closed) return;
	let done = said.get(visit);
	if (!done) said.set(visit, (done = new Set()));
	for (const [path, how] of page) {
		if (done.has(path)) continue;
		done.add(path);
		console.error(
			new OgygiaError('transportable_class_missing', { tag: path, failure: how }),
			class_download_failure(path)
		);
	}
}

if (typeof document !== 'undefined')
	// oxlint-disable-next-line ogygia/owned-effects -- the module's own cache reset on each page swap, once per module: it lives as long as the document
	document.addEventListener('og:after-swap', () => page_applied(runtime_session.visit));

function page_paths(region: Element, want: Set<string>): Set<string> {
	for (let el = region.parentElement; el; el = el.parentElement)
		if (el.tagName === 'OGYGIA-PROVIDE')
			scan(el.querySelector(`:scope > script[${OGYGIA_PROVIDE}]`)?.textContent, want);
	const doc = region.ownerDocument;
	scan(doc.querySelector(`script[${OGYGIA_PROVIDE_PAGE}]`)?.textContent, want);
	for (const p of seed_classes_of(runtime_session.visit, doc)) want.add(p);
	return want;
}

async function settle(path: string, visit: PageVisit): Promise<void | Stale> {
	const owner = visit.scope;
	if (class_given_up(path, null)) return;
	await load(path);
	for (let tries = 1; ; tries++) {
		if (owner.closed) return STALE;
		const failure = class_download_failure(path);
		if (failure === undefined || class_given_up(path, owner)) return;
		const known = import_known(failure);
		const dropped = browser_offline() || (await import_dropped(failure));
		if (owner.closed) return STALE;
		const for_page = dropped || !known;
		const next = for_page ? next_try(true, tries, region_fetch) : GIVE_UP;
		if (next === GIVE_UP) {
			let how: ClassFailure = 'unknown';
			if (dropped) how = 'dropped';
			else if (known) how = 'failed';
			give_up_class(path, how, for_page ? owner : null);
			return;
		}
		if (next === WAIT_ONLINE) tries = 0;
		const wait = owner.child();
		try {
			$await(
				wait.task(
					() =>
						new Promise<void>((resolve) => {
							if (next === WAIT_ONLINE) wait.listen(window, 'online', () => resolve());
							else wait.later(resolve, next);
						})
				),
				STALE
			);
		} finally {
			wait.close();
		}
		await load(path);
	}
}

// oxlint-disable-next-line ogygia/no-promise-cache -- not a cache of work: each page's one settle of each class, which never rejects, shared by the regions that wait on it and gone with the page's visit
const settles = new WeakMap<PageVisit, Map<string, Promise<void | Stale>>>();

function settled(visit: PageVisit, want: Set<string>): Promise<unknown> | null {
	if (!want.size) return null;
	let page = settles.get(visit);
	if (!page) settles.set(visit, (page = new Map()));
	const pending: Promise<void | Stale>[] = [];
	for (const p of want) {
		let one = page.get(p);
		if (!one) page.set(p, (one = settle(p, visit)));
		pending.push(one);
	}
	return Promise.all(pending);
}

/**
 * The classes the page values above `region` hold (its provided contexts, the page seed), each
 * loaded, or given up for this page and said once, before the region reads them (#2289). A load
 * that got no response is tried again on `region_fetch`'s backoff, and waits for the network while
 * the browser is offline; the page owns the tries, so a region that leaves does not stop them, and
 * each class has its own. A page that ends while they settle hands a region it keeps over to the
 * page on screen: its values are settled again, for it; a region the page took with it waits for
 * nothing more. `null` when they hold none.
 */
export function page_values_ready(region: Element): Promise<unknown> | null {
	if (!paths.length) return null;
	const visit = runtime_session.visit;
	const want = page_paths(region, new Set());
	const ready = settled(visit, want);
	if (ready === null) return null;
	return ready.then((all) => {
		if (!(all as unknown[]).includes(STALE)) {
			owe(visit, want);
			if (runtime_session.visit === visit) page_applied(visit);
			return all;
		}
		return runtime_session.visit !== visit && region.isConnected ? page_values_ready(region) : all;
	});
}

/**
 * The classes the seeds of `doc` (a navigation's or a soft refresh's incoming document) hold,
 * settled as {@link page_values_ready} settles them, for `visit` (the page `doc` brings, or the
 * page a soft refresh refreshes), before the router reads them. A navigation's page takes them as
 * its seeds' classes; a soft refresh's, once it applies. A class given up is owed to `visit`, said
 * by {@link page_applied} once the page or the refresh applies: a soft refresh keeps its own until
 * it applies, so one that is refused says nothing. Given the live document (page facts), the
 * page's own seed classes. `null` when they hold none.
 */
export function page_classes_for(doc: Document, visit: PageVisit): Promise<unknown> | null {
	if (!paths.length) return null;
	const live = typeof document !== 'undefined' && doc === document;
	const want = live ? seed_classes_of(visit, doc) : classes_in_seeds(doc);
	const refresh = !live && runtime_session.visit === visit;
	if (!live && !refresh) page_seeds.set(visit, want);
	return (
		settled(visit, want)?.then((all) => {
			owe(visit, want, refresh ? doc : visit);
			return all;
		}) ?? null
	);
}

/** Whether `failure` is the failed load of a class module the page on screen gave up (or the tab
 *  did): a region whose own props hold that class fails at once, with no tries of its own, as the
 *  page's tries were its. */
export function given_up_failure(failure: unknown): boolean {
	for (const path of paths)
		if (
			class_download_failure(path) === failure &&
			class_given_up(path, runtime_session.visit.scope)
		)
			return true;
	return false;
}

/** The loads this island's own props need, or `null` when none (the common case: an app without
 *  transportables, or an island that carries none). The classes its page values hold load through
 *  the page's settle, started here and waited on by {@link page_values_ready}: once per page, never
 *  once per region. */
export function wire_classes_for(region: Element): Promise<unknown> | null {
	if (!paths.length) return null;
	const want = new Set<string>();
	const page = page_paths(region, new Set());
	// oxlint-disable-next-line ogygia/no-silent-failures -- a settle never rejects: the region waits on the same one after its load slot (page_values_ready), which says its end
	void settled(runtime_session.visit, page);
	if (wire_all) for (const p of paths) want.add(p);
	else {
		const stamp = props_sidecar_of(region)?.getAttribute(OG_WIRE);
		if (stamp) for (const p of stamp.split(' ')) if (p) want.add(p);
	}
	for (const p of page) want.delete(p);
	if (!want.size) return null;
	const pending: Promise<unknown>[] = [];
	for (const p of want) pending.push(load(p));
	return Promise.all(pending);
}
