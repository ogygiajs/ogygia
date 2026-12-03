import { plainFlights, type Life, type Run } from '@ogygia/machine';
import * as fsm from '@ogygia/machine';
import { wire_loaders, wire_all } from 'ogygia:region';
import { import_again } from './import-again.ts';
import { download_next, GIVE_UP, WAIT_ONLINE, type DownloadVerdict } from './network.ts';
import {
	class_download_failure,
	class_give_up,
	class_given_up,
	give_up_class,
	note_class_download,
	FOR_TAB,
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
const owed = new WeakMap<PageVisit, Map<string, ClassFailure>>();
const said = new WeakMap<PageVisit, Set<string>>();

function owe(visit: PageVisit, want: Iterable<string>): void {
	for (const path of want) {
		const how = class_give_up(path, visit.scope);
		if (how === null || said.get(visit)?.has(path)) continue;
		let page = owed.get(visit);
		if (!page) owed.set(visit, (page = new Map()));
		page.set(path, how);
	}
}

type Holder = {
	readonly key: object;
	readonly life: Life;
	readonly visit: PageVisit;
	readonly doc?: Document;
};

const page_holder = (visit: PageVisit): Holder => ({ key: visit, life: visit.scope, visit });
const pendings = new WeakMap<Document, Holder>();
const latest_pending = new WeakMap<PageVisit, Holder>();

function pending_holder(doc: Document, visit: PageVisit): Holder {
	let holder = pendings.get(doc);
	if (holder && holder.visit === visit && !holder.life.closed) return holder;
	latest_pending.get(visit)?.life.close();
	holder = { key: {}, life: visit.scope.child(), visit, doc };
	pendings.set(doc, holder);
	latest_pending.set(visit, holder);
	return holder;
}

function commit(holder: Holder): void {
	const visit = holder.visit;
	const want = classes_in_seeds(holder.doc!);
	page_seeds.set(visit, want);
	for (const path of want) {
		const how = class_give_up(path, holder.life);
		if (how !== null) give_up_class(path, how, FOR_TAB.has(how) ? null : visit.scope);
	}
	holder.life.close();
	if (latest_pending.get(visit) === holder) latest_pending.delete(visit);
	owe(visit, want);
}

/**
 * `visit` (a page) applied what it read: a navigation's page swapped in, a soft refresh of `doc`
 * applied, or a region read its values. A navigation's or a refresh's give-ups were its own until
 * now (a called-off or refused one leaves none); they become the page's, and its seeds' classes
 * the page's. Says `transportable_class_missing` for each class the page read given up, once per
 * page; a tab-wide give-up is said by every page that reads the class, as a dropped one is by its
 * own.
 */
export function page_applied(visit: PageVisit, doc?: Document): void {
	const pending = doc ? pendings.get(doc) : undefined;
	if (pending && pending.visit === visit && !pending.life.closed) commit(pending);
	const page = owed.get(visit);
	owed.delete(visit);
	if (!page || visit.scope.closed) return;
	let done = said.get(visit);
	if (!done) said.set(visit, (done = new Set()));
	for (const [path, how] of page) {
		if (done.has(path) || class_download_failure(path) === undefined) continue;
		done.add(path);
		console.error(
			new OgygiaError('transportable_class_missing', { tag: path, failure: how }),
			class_download_failure(path)
		);
	}
}

if (typeof document !== 'undefined')
	// oxlint-disable-next-line ogygia/owned-effects -- on each page swap, the page the navigation brought applies what it read (said once it shows); added once per module, it lives as long as the document
	document.addEventListener('og:after-swap', () => {
		const visit = runtime_session.visit;
		page_applied(visit, latest_pending.get(visit)?.doc);
	});

function page_paths(region: Element, want: Set<string>): Set<string> {
	for (let el = region.parentElement; el; el = el.parentElement)
		if (el.tagName === 'OGYGIA-PROVIDE')
			scan(el.querySelector(`:scope > script[${OGYGIA_PROVIDE}]`)?.textContent, want);
	const doc = region.ownerDocument;
	scan(doc.querySelector(`script[${OGYGIA_PROVIDE_PAGE}]`)?.textContent, want);
	return seed_and_facts(runtime_session.visit, doc, want);
}

/** The classes of the page seed and remote seed `visit` holds, and of the page facts its answers
 *  brought, added to `want`. */
function seed_and_facts(visit: PageVisit, doc: Document, want: Set<string>): Set<string> {
	for (const p of seed_classes_of(visit, doc)) want.add(p);
	for (const text of visit.facts) scan(text, want);
	return want;
}

type PageClassStates = {
	idle: {};
	loading: { tries: number };
	retrying: { tries: number; error: unknown };
	offline: { error: unknown };
	settled: {};
};

const page_class_steps = {
	idle: ['loading', 'settled'],
	loading: ['retrying', 'offline', 'settled'],
	retrying: ['loading'],
	offline: ['loading'],
	settled: []
} as const;

const page_class_definition = $machine<PageClassStates>()({
	name: 'page class',
	initial: 'idle',
	steps: page_class_steps
});

type PageClass = Run<PageClassStates, typeof page_class_steps>;

const VERDICT_FAILURE: Readonly<Record<DownloadVerdict, ClassFailure>> = {
	dropped: 'dropped',
	answered: 'failed',
	threw: 'threw',
	unknown: 'unknown'
};

const given_up_for = (path: string, holder: Holder): boolean =>
	class_given_up(path, holder.life) || class_given_up(path, holder.visit.scope);

const settled_now = (path: string, holder: Holder): boolean =>
	class_download_failure(path) === undefined || given_up_for(path, holder);

async function attempt(m: PageClass, path: string, holder: Holder, tries: number): Promise<void> {
	m.go('loading', { tries });
	const visit = m.visit();
	$await(visit.task(() => load(path)));
	const failure = class_download_failure(path);
	if (failure === undefined || given_up_for(path, holder)) {
		m.go('settled');
		return;
	}
	const after = $await(visit.task(() => download_next(failure, tries + 1, region_fetch)));
	if (settled_now(path, holder)) m.go('settled');
	else if (after.next === GIVE_UP) {
		const how = VERDICT_FAILURE[after.verdict];
		const tab = FOR_TAB.has(how) && holder.key === holder.visit;
		give_up_class(path, how, tab ? null : holder.life);
		m.go('settled');
	} else if (after.next === WAIT_ONLINE) {
		m.go('offline', { error: failure });
		// oxlint-disable-next-line ogygia/no-silent-failures -- an attempt never rejects: it moves its machine, which its waiters read
		m.visit().listen(window, 'online', () => void attempt(m, path, holder, 0));
	} else {
		m.go('retrying', { tries: tries + 1, error: failure });
		// oxlint-disable-next-line ogygia/no-silent-failures -- an attempt never rejects: it moves its machine, which its waiters read
		m.visit().later(() => void attempt(m, path, holder, tries + 1), after.next);
	}
}

function settle(path: string, holder: Holder): Promise<unknown> {
	const m: PageClass = fsm.createRun(page_class_definition);
	holder.life.defer(() => m.stop());
	if (given_up_for(path, holder)) m.go('settled');
	// oxlint-disable-next-line ogygia/no-silent-failures -- an attempt never rejects: it moves its machine, which its waiters read
	else void attempt(m, path, holder, 0);
	return m.wait('settled');
}

// oxlint-disable-next-line ogygia/no-promise-cache -- not a cache of work: each holder's one settle of each class, which never rejects, shared by the regions that wait on it and gone with the holder
const settles = new WeakMap<object, Map<string, Promise<unknown>>>();

/**
 * The settle of `path` by the other holder on `holder`'s page (the page's own, or its latest soft
 * refresh's), which `holder` waits for before it loads anything. A refresh that gave the class up
 * spent the tries the page would spend now, so the page takes its give-up as its own and asks for
 * nothing more; the page's give-up is already the refresh's to honor.
 */
function beside(holder: Holder, path: string): Promise<unknown> | undefined {
	const page = holder.key === holder.visit;
	const other = page ? latest_pending.get(holder.visit) : undefined;
	const first = settles.get(page ? (other?.key ?? {}) : holder.visit)?.get(path);
	if (!first || !other) return first;
	return first.then(() => {
		const how = class_give_up(path, other.life);
		if (how !== null && !other.life.closed)
			give_up_class(path, how, FOR_TAB.has(how) ? null : holder.visit.scope);
	});
}

function settled(holder: Holder, want: Set<string>): Promise<unknown> | null {
	if (!want.size) return null;
	let page = settles.get(holder.key);
	if (!page) settles.set(holder.key, (page = new Map()));
	const pending: Promise<unknown>[] = [];
	for (const p of want) {
		let one = page.get(p);
		if (!one) {
			const first = beside(holder, p);
			one = first ? first.then(() => settle(p, holder)) : settle(p, holder);
			page.set(p, one);
		}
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
	return read_for(visit, page_paths(region, new Set()), () =>
		region.isConnected ? page_values_ready(region) : null
	);
}

/**
 * The classes the page value `text` holds (a streamed page value, resolved after the seed), settled
 * for the page on screen as {@link page_values_ready} settles a seed's, before it is read (#2326).
 * A page that ends meanwhile settles nothing more: the value is the page's that asked. `null` when
 * it holds none.
 */
export function page_text_ready(text: string): Promise<unknown> | null {
	if (!paths.length) return null;
	const want = new Set<string>();
	scan(text, want);
	return read_for(runtime_session.visit, want, () => null);
}

/** `want` settled for `visit`, then owed and said for it as it reads; once `visit` ended, `again`. */
function read_for(
	visit: PageVisit,
	want: Set<string>,
	again: () => Promise<unknown> | null
): Promise<unknown> | null {
	const ready = settled(page_holder(visit), want);
	if (ready === null) return null;
	return ready.then((all) => {
		if (visit.scope.closed) return again() ?? all;
		owe(visit, want);
		page_applied(visit);
		return all;
	});
}

/**
 * The classes the seeds of `doc` (a navigation's or a soft refresh's incoming document) hold,
 * settled as {@link page_values_ready} settles them, for `visit` (the page `doc` brings, or the
 * page a soft refresh refreshes), before the router reads them. A navigation's or a refresh's
 * give-ups are its own until it applies ({@link page_applied}): one called off or refused leaves
 * none, even for a class whose download got an answer. `kind` says which: a navigation's incoming
 * page, a soft refresh of the page on screen, or the page on screen's own seed (its page facts,
 * `doc` the live document, settled and owed for the page itself). `null` when they hold none.
 */
export function page_classes_for(
	doc: Document,
	visit: PageVisit,
	kind: 'navigation' | 'refresh' | 'facts'
): Promise<unknown> | null {
	if (!paths.length) return null;
	if (kind !== 'facts') return settled(pending_holder(doc, visit), classes_in_seeds(doc));
	const want = seed_and_facts(visit, doc, new Set());
	return (
		settled(page_holder(visit), want)?.then((all) => {
			owe(visit, want);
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
	void settled(page_holder(runtime_session.visit), page);
	if (wire_all) for (const p of paths) want.add(p);
	else {
		const stamp = props_sidecar_of(region)?.getAttribute(OG_WIRE);
		if (stamp) for (const p of stamp.split(' ')) if (p) want.add(p);
	}
	for (const p of page) want.delete(p);
	const scope = runtime_session.visit.scope;
	const pending: Promise<unknown>[] = [];
	for (const p of want) if (!class_given_up(p, scope)) pending.push(load(p));
	return pending.length ? Promise.all(pending) : null;
}
