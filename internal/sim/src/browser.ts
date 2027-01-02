/**
 * The browsers of the world: happy-dom, one `Browser` per visitor (its own cookies), any number of
 * tabs each. happy-dom is the DOM chosen (internal/notes/dst.md says why): it runs a page's module
 * scripts and their dynamic `import()`s itself, through its own fetch, which this file routes into
 * the simulated network; it has tabs, history (back, forward, reload) and a cookie jar; and it calls
 * us before a document's first script (`beforeContentCallback`), which is where each document gets
 * its simulated platform.
 *
 * Each document is its own realm in the loop (`tab-2#3`: tab 2's third document), so a document's
 * timers die with it when the tab navigates away, as in a browser.
 */
import { ear } from '@ogygia/tooling/e2e/sim-observe.ts';
import { Browser, BrowserErrorCaptureEnum, type BrowserPage, type BrowserWindow } from 'happy-dom';
import CookieStringUtility from 'happy-dom/lib/cookie/urilities/CookieStringUtility.js';
import * as PropertySymbol from 'happy-dom/lib/PropertySymbol.js';
import WindowBrowserContext from 'happy-dom/lib/window/WindowBrowserContext.js';
import { on_navigation_start, restore_history, save_history, type SavedHistory } from './happy.ts';
import type { Loop } from './loop.ts';
import type { Network } from './network.ts';
import {
	install,
	message_channel,
	platform,
	site,
	SITES,
	type Collector,
	type RealmOptions
} from './platform.ts';
import { hash, type Rng } from './rng.ts';
import {
	install_timeline,
	record_download,
	stamp,
	type Engine,
	type NavigationType
} from './timeline.ts';
import { install_layout, VIEWPORT } from './layout.ts';

/** `SIM_STACKS=1`: a page's uncaught error carries its stack (to triage a seed). */
/** What a browser says when one of Kit's own boot imports failed: its entry files, or a route
 *  node its start loads (test/kit-boot-import-offline.node.test.ts). */
const KIT_BOOT_IMPORT_FAILED =
	/Failed to fetch dynamically imported module: \S*\/_app\/immutable\/(?:entry|nodes)\//;
const STACKS = process.env.SIM_STACKS === '1';

/** Where a tab's requests go: the world's front door (the CDN, then the servers). */
export type Route = (request: Request, from: string) => Promise<Response>;

export interface Tab {
	readonly name: string;
	readonly page: BrowserPage;
	/** The realm of the document it shows now: the next document's from the moment a navigation
	 *  replaced its window, its download still on the way or not (happy-dom unloads the page it
	 *  left then). */
	realm: string;
	/** Documents it has shown (and navigations called off before theirs came: each took a realm). */
	documents: number;
	/** Navigations it started, the visitor's or the page's: only the latest is still going. */
	navigations: number;
	/** A navigation started and its document has not come yet. */
	awaiting: boolean;
	/** The tab's history as it was before that navigation started (`awaiting`): what calling it
	 *  off puts back. */
	before: SavedHistory | null;
	/** The latest navigation: when it started (virtual ms) and how its document is reached. Its
	 *  document's clock and navigation timing start there (./timeline.ts). */
	started: { at: number; type: NavigationType } | null;
	/** What the page reported: uncaught errors, failed scripts, console errors. */
	readonly errors: string[];
	readonly console: string[];
	/** The realm of the document that said each line of `errors` and `console`. */
	readonly said_by: Map<string, string>;
	/** The document's simulated platform (its outstanding timers, for the leak oracle). */
	platform: ReturnType<typeof platform> | null;
	/** Behind another of its visitor's tabs (`Browsers.focus`): its document's `visibilityState` is
	 *  `hidden`, and its animation frames wait until it is shown, as a browser's do. */
	hidden: boolean;
	/** The realms of its documents that were ever shown (a document loaded behind and never looked
	 *  at is not among them). */
	readonly seen: Set<string>;
	/** The realms of its documents whose observers had a frame (a tab renders one only while shown):
	 *  one shown as it came but behind before its runtime watched anything never had one. */
	readonly framed: Set<string>;
	/** Whether its document's next frame would do something: run an animation frame asked for
	 *  while it was hidden, or tell an observer of a target it never reported, or one that came on
	 *  screen or left it since. Behind another tab, that frame waits until the visitor looks. */
	owes_frame(): boolean;
	/** The address of its document whose island load gate had opened when DOMContentLoaded fired
	 *  (oracles.ts `parsed_first`), or null. */
	early_gate: string | null;
	/** What the shown document holds now (the leak oracle's sample). */
	held(): Held;
	/** The listeners it holds, each as `window|document <type> <its code's hash>` (with
	 *  `SIM_SITES=1`, and the line that added it): the leak oracle's per-listener counts. */
	listening(): string[];
	/** The observers observing, each as `<Name> <its callback's code hash>`: the leak oracle's
	 *  per-observer counts. */
	watching(): string[];
	/** Observers still observing whose every watched element has left the document (their owner
	 *  ended and nothing disconnected them), each as `<Name> watching <the first one's tag>`. */
	orphans(): string[];
	/** The elements observers of kind `name` (`IntersectionObserver`, ...) observe now. */
	observed(name: string): Element[];
	/** When the router swapped the shown document's page (`og:before-swap`, virtual ms): where one
	 *  visit of the document ends and the next begins. */
	swaps: number[];
	/** Each document's {@link swaps}, by realm, a left one's too. */
	readonly swaps_by: Map<string, number[]>;
	/** Each document's machine move log (`__ogygia_moves()`, rules builds), by realm, a left one's
	 *  too: a hard navigation inside one action replaces a document before it is looked at. */
	readonly moves_by: Map<string, () => string>;
	/** What each region of the shown document announced (`ogygia:hydrated`, `ogygia:live`), as a
	 *  listener of the app's on the document hears it: bubbling, never capturing. */
	heard: Map<Element, Heard[]>;
	/** What the tab's documents heard of their lifecycle and ogygia's events, in order (the
	 *  differential's `ear`, @ogygia/tooling/e2e/sim-observe.ts): read and emptied by a look. */
	readonly lifecycle: string[];
}

/** A region event a document's listener heard, and what the region showed once it was sent. */
export interface Heard {
	readonly type: 'ogygia:hydrated' | 'ogygia:live';
	/** Virtual ms. */
	readonly at: number;
	/** The region's `entry` then: the module (or, static, the region) the tick was. */
	readonly entry: string;
	/** {@link own_text}, read once the event's own microtasks ran (a kept-alive island's new props
	 *  render in one). */
	readonly shown: string;
}

/** Has the island load gate (load-scheduler.ts `critical-gate`) gone past the paint, in `moves`
 *  (a page's `__ogygia_moves()`)? A click only marks it `touched`; `waiting` and `settled` come
 *  after the document is parsed and painted. */
export function gate_open_early(moves: string): boolean {
	return /^critical-gate\S* \S+ -> (waiting|settled)$/m.test(moves);
}

/** What a region shows of its own, as text: less a region inside it (its own answer comes on its
 *  own), a button (its own count, the visitor's), the page's data a soft refresh changes in place
 *  (the random app's `data-gen-page`), and a remote query's line while it waits or after it failed
 *  (`data-gen-pending`, `data-gen-error`: its answer is a region of its own, gen 650). */
export function own_text(region: Element): string {
	const copy = region.cloneNode(true) as Element;
	for (const el of copy.querySelectorAll(
		'ogygia-region, button, [data-gen-page], [data-gen-pending], [data-gen-error], script, style'
	))
		el.remove();
	return (copy.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/** What a document holds that outlives a page visit if nobody lets it go. */
export interface Held {
	/** Listeners on its window and document. */
	readonly listeners: number;
	/** Intervals running (a timeout ends on its own; an interval a closed visit forgot runs forever). */
	readonly intervals: number;
	/** Observers observing (Intersection, Mutation, Resize, Performance). */
	readonly observers: number;
	/** `<head>`'s children (each client navigation merges a head in: one that only grows leaks). */
	readonly head: number;
	/** Elements in the document, less what its regions show (the same page, visited again, shows
	 *  the same page). */
	readonly elements: number;
}

export interface Visitor {
	readonly name: string;
	readonly browser: Browser;
	readonly tabs: Tab[];
}

export interface BrowsersOptions {
	loop: Loop;
	rng: Rng;
	network: Network;
	route: Route;
	/** The app's origin (`https://app.test`). */
	origin: string;
	/** The world's buggify swarm, for each tab's platform. */
	buggify?: (realm: string, point: string) => boolean;
	/** How each document's resource timing reads (./timeline.ts). Default `status`. */
	timeline?: Engine;
	/** Whether the engine has `requestIdleCallback` (Safari ships none: code that waits for an idle
	 *  moment takes its own fallback there). Default true. */
	idle?: boolean;
	/** The world's collector when collection is on; each tab's platform installs weak references
	 *  bound to it. Omitted: the run's WeakRef holds and its finalizers never run. */
	collector?: Collector | null;
}

export class Browsers {
	readonly #o: BrowsersOptions;
	readonly visitors: Visitor[] = [];
	#tabs = 0;

	constructor(options: BrowsersOptions) {
		this.#o = options;
		options.network.tell((name, online) => this.#line(name, online));
	}

	/** A tab lost the network or got it back: its document hears it, as a task of its own
	 *  (`offline` or `online` on its window; `navigator.onLine` reads the network: `#arrive`). */
	#line(name: string, online: boolean): void {
		const tab = this.visitors.flatMap((v) => v.tabs).find((t) => t.name === name);
		if (tab === undefined) return;
		const window = tab.page.mainFrame.window as unknown as Window & { Event: typeof Event };
		const type = online ? 'online' : 'offline';
		this.#o.loop.add(tab.realm, type, 0, () => window.dispatchEvent(new window.Event(type)));
	}

	/** A new visitor: their own browser, cookies and storage. */
	visitor(name: string): Visitor {
		const o = this.#o;
		const browser = new Browser({
			settings: {
				errorCapture: BrowserErrorCaptureEnum.tryAndCatch,
				// (a simulated page runs the app's own scripts: the trusted code under test)
				enableJavaScriptEvaluation: true,
				suppressInsecureJavaScriptEnvironmentWarning: true,
				disableJavaScriptFileLoading: false,
				// (stylesheets load over the simulated network: the router moves them between pages)
				enableCSSFileLoading: true,
				// (and images: one not yet come is not `complete`, which the critical wait reads)
				enableImageFileLoading: true,
				// (the real-browser player's, which the layout reads too: a media query, innerWidth)
				viewport: { width: VIEWPORT.w, height: VIEWPORT.h, devicePixelRatio: 1 },
				navigator: {
					userAgent: 'Mozilla/5.0 (ogygia-sim) AppleWebKit/537.36 Chrome/140.0 Safari/537.36'
				},
				fetch: {
					interceptor: {
						beforeAsyncRequest: async ({ request, window }) => {
							// (each window's request is its document's: a document's own request comes from
							// its new window, before it arrives, and a navigation the page started itself
							// replaced the tab's window without `#start`; a frame inside the page is the page's)
							const known = this.#windows.get(window);
							const tab = known ?? this.#find(window);
							const from =
								this.#realms.get(window) ??
								(tab === undefined
									? 'browser'
									: (tab.page.mainFrame.window as unknown) === window
										? this.#claim(tab, window)
										: tab.realm);
							const W = window as unknown as {
								Response: typeof Response;
								Headers: typeof Headers;
								TypeError: typeof TypeError;
								DOMException: typeof DOMException;
							};
							let url = new URL(request.url);
							let method = request.method;
							let body =
								method === 'GET' || method === 'HEAD'
									? undefined
									: new Uint8Array(await request.arrayBuffer());
							const jar = this.#context_of(browser);
							// (a shown document's download is in its resource timing, with what it got)
							const timed = known !== undefined ? window : null;
							const started = timed
								? (window as unknown as { performance: { now(): number } }).performance.now()
								: 0;
							const timing = (status: number | null) => {
								if (timed)
									record_download(timed, o.timeline ?? 'status', request.url, status, started);
							};
							// the page's signal, on the wire: a fetch the page calls off is called off there, as
							// a browser's is (happy-dom's signal never reached the network: a hole its region let
							// go downloaded its answer anyway; test/page-abort.node.test.ts)
							const page_signal = request.signal ?? null;
							const line = new AbortController();
							// (the page's realm's AbortError, which a body read passes on as it is)
							const call_off = () => {
								o.loop.note(`${from} calls off ${url.pathname}${url.search.slice(0, 24)}`);
								line.abort(new W.DOMException('The operation was aborted.', 'AbortError'));
							};
							if (page_signal?.aborted) call_off();
							else page_signal?.addEventListener('abort', call_off, { once: true });
							// a browser follows a redirect itself (happy-dom hands an intercepted answer back as
							// it is): each leg is a request on the network, with its cookies, and the answer
							// carries the URL it came from (a document's address is that URL)
							for (let hops = 0; ; hops++) {
								const headers = new Headers();
								request.headers.forEach((v: string, k: string) => headers.set(k, v));
								if (body === undefined) headers.delete('content-type');
								const cookies = jar.cookieContainer.getCookies(url, false);
								if (cookies.length > 0)
									headers.set('cookie', CookieStringUtility.cookiesToString(cookies));
								// the page it came from, by the request's policy (happy-dom works it out before
								// the interceptor and adds the header after it: test/referer.test.ts)
								const referrer = (request as unknown as Record<symbol, unknown>)[
									PropertySymbol.referrer
								];
								if (referrer instanceof URL) headers.set('referer', referrer.href);
								// a browser sends its document's origin with every request that is not a GET
								// or HEAD (happy-dom does not; Kit refuses a remote call without it: 403)
								if (method !== 'GET' && method !== 'HEAD' && !headers.has('origin'))
									headers.set(
										'origin',
										new URL((window as unknown as { location: { href: string } }).location.href)
											.origin
									);
								const sent = new Request(url, { method, headers, body, signal: line.signal });
								// (the entry lands once the last leg's body has come, or broke off: a
								// redirect's leg is no download of its own)
								let last = false;
								let came: number | null = null;
								const ended = (_whole: boolean, status: number) => {
									came = status;
									if (last) timing(status);
								};
								let answer: Response;
								try {
									answer = await o.network.send(from, sent, (r) => o.route(r, from), ended);
								} catch (error) {
									timing(null);
									if (line.signal.aborted)
										throw new W.DOMException('The operation was aborted.', 'AbortError');
									throw new W.TypeError(error instanceof Error ? error.message : String(error));
								}
								for (const c of answer.headers.getSetCookie()) {
									const cookie = CookieStringUtility.stringToCookie(url, c);
									if (cookie) jar.cookieContainer.addCookies([cookie]);
								}
								const location = answer.headers.get('location');
								const redirect = [301, 302, 303, 307, 308].includes(answer.status);
								if (redirect && location !== null && request.redirect !== 'manual') {
									void answer.body?.cancel();
									if (request.redirect === 'error' || hops === 20) {
										timing(null);
										throw new W.TypeError('Failed to fetch (redirect)');
									}
									url = new URL(location, url);
									// (303, and 301/302 after a POST, go on as a GET without the body)
									if (answer.status === 303 || (answer.status < 303 && method === 'POST')) {
										method = method === 'HEAD' ? 'HEAD' : 'GET';
										body = undefined;
									}
									continue;
								}
								const out = new W.Headers();
								answer.headers.forEach((v, k) => {
									if (k === 'set-cookie') return;
									out.append(k, v);
								});
								const response = new W.Response(answer.body, {
									status: answer.status,
									statusText: answer.statusText,
									headers: out
								}) as Response & { url: string; redirected: boolean };
								Object.assign(response, { url: url.href, redirected: hops > 0 });
								last = true;
								if (came !== null) timing(came);
								return response as never;
							}
						}
					}
				},
				navigation: {
					beforeContentCallback: (window: BrowserWindow) => this.#arrive(window)
				}
			}
		});
		const v: Visitor = { name, browser, tabs: [] };
		this.visitors.push(v);
		return v;
	}

	readonly #windows = new WeakMap<object, Tab>();
	/** Each document's window, by its realm's `Promise`: whose a rejection nobody handled is. */
	readonly #by_promise = new WeakMap<object, { tab: Tab; window: object }>();
	/** Each tab's document's layout (its IntersectionObserver frames wait while the tab is hidden). */
	readonly #layouts = new WeakMap<Tab, { shown(): void; owes(): boolean }>();
	/** The last error happy-dom wrote to a tab's page console (why an element's load failed). */
	readonly #said = new WeakMap<Tab, string>();
	/** Documents whose answer came, and whose content happy-dom has not written yet: it writes it in
	 *  the document's first frame, into whichever window the frame holds by then. */
	readonly #unwritten = new WeakSet<object>();
	/** Documents (realms) a script or stylesheet of which failed to load, a module ogygia says
	 *  needs a reload (`chunk_reload_needed`), or one of Kit's own boot imports (an entry, a route
	 *  node: Kit shows its error page and never retries): a browser never loads it again, so the
	 *  page stays without it whatever the network does next. */
	readonly #unloaded = new Set<string>();

	/** Whether a script or stylesheet of document `realm` failed to load. */
	lacks_a_file(realm: string): boolean {
		return this.#unloaded.has(realm);
	}

	#context_of(browser: Browser) {
		return browser.defaultContext as unknown as {
			cookieContainer: {
				getCookies(url: URL, http: boolean): never[];
				addCookies(c: unknown[]): void;
			};
		};
	}

	/** Each window of a tab's main frame, its document's realm (`#claim`). */
	readonly #realms = new WeakMap<object, string>();

	/**
	 * The tab's main frame holds `window`, a document's: its realm, taken the first time the tab is
	 * seen with it (a navigation replaced the window, its download asked, or its content came). The
	 * tab leaves the document it showed then, as happy-dom unloads it then (test/left-document.node.test.ts).
	 */
	#claim(tab: Tab, window: object): string {
		const had = this.#realms.get(window);
		if (had !== undefined) return had;
		this.#leave(tab);
		tab.documents++;
		tab.realm = `${tab.name}#${tab.documents}`;
		this.#realms.set(window, tab.realm);
		return tab.realm;
	}

	/** A document is about to run its first script: it gets its simulated platform. */
	#arrive(window: BrowserWindow): void {
		const tab = this.#find(window);
		// (a frame inside the page is not the tab's document)
		if (tab === undefined || (tab.page.mainFrame.window as unknown) !== window) return;
		// (happy-dom points a new document's window at the window it replaced: a top-level
		// window's parent and top are itself, as a browser's are, so the left window is let go)
		const self = window as unknown as Record<symbol, unknown>;
		self[PropertySymbol.parent] = window;
		self[PropertySymbol.top] = window;
		this.#claim(tab, window);
		tab.awaiting = false;
		tab.before = null;
		const started = tab.started ?? { at: this.#o.loop.now, type: 'navigate' as const };
		tab.started = null;
		const options: RealmOptions = {
			name: tab.realm,
			loop: this.#o.loop,
			rng: this.#o.rng,
			buggify: this.#o.buggify,
			born: started.at,
			hidden: () => tab.hidden
		};
		const p = platform(options);
		// (the document's own performance, its clock the realm's; before `install`, which sets the
		// `now` of the window's performance: its own, no longer the host's one object)
		install_timeline(window, {
			now: p.performance!.now.bind(p.performance),
			origin: p.Date.now() - p.performance!.now(),
			url: window.location.href,
			type: started.type
		});
		// (its response came: the document's parse starts now)
		stamp(window, 'responseStart');
		stamp(window, 'responseEnd');
		install(window, p, this.#o.collector ?? null);
		// (happy-dom asks for that first frame right after this callback)
		this.#unwritten.add(window);
		const w_frame = window as unknown as {
			requestAnimationFrame: (fn: (t: number) => void) => number;
		};
		const ask = w_frame.requestAnimationFrame;
		w_frame.requestAnimationFrame = (fn) => {
			w_frame.requestAnimationFrame = ask;
			return ask((t) => {
				this.#unwritten.delete(window);
				fn(t);
			});
		};
		if (!tab.hidden) tab.seen.add(tab.realm);
		// (a tab behind another says so, as a browser's does: `Browsers.focus`)
		for (const [key, value] of [
			['visibilityState', () => (tab.hidden ? 'hidden' : 'visible')],
			['hidden', () => tab.hidden]
		] as const)
			Object.defineProperty(window.document, key, { get: value, configurable: true });
		// (an engine with no idle callbacks: Safari)
		if (this.#o.idle === false) {
			const w = window as unknown as Record<string, unknown>;
			delete w.requestIdleCallback;
			delete w.cancelIdleCallback;
		}
		if ((window as unknown as { MessageChannel?: unknown }).MessageChannel === undefined)
			Object.defineProperty(window, 'MessageChannel', {
				value: message_channel(this.#o.loop, tab.realm),
				writable: true,
				configurable: true
			});
		// happy-dom has no SVGAElement (an `<a>` inside `<svg>`, a link a router must handle):
		// what `instanceof SVGAElement` would answer in a browser
		const w_svg = window as unknown as { SVGAElement?: unknown; SVGElement: new () => object };
		if (w_svg.SVGAElement === undefined) {
			const SVGElement = w_svg.SVGElement;
			Object.defineProperty(window, 'SVGAElement', {
				value: class SVGAElement extends SVGElement {
					static [Symbol.hasInstance](el: unknown): boolean {
						return el instanceof SVGElement && (el as Element).localName === 'a';
					}
				},
				writable: true,
				configurable: true
			});
		}
		// (a layout, and the IntersectionObserver that reads it: happy-dom's never reports)
		const realm = tab.realm;
		this.#layouts.set(
			tab,
			install_layout(
				window,
				this.#o.loop,
				realm,
				() => tab.hidden,
				() => tab.framed.add(realm)
			)
		);
		// (the tab's network, as a browser's `navigator.onLine` reads its own: test/online.node.test.ts)
		const network = this.#o.network;
		Object.defineProperty(window.navigator, 'onLine', {
			get: () => network.online(tab.name),
			configurable: true
		});
		tab.platform = p;
		this.#windows.set(window, tab);
		this.#by_promise.set((window as unknown as { Promise: object }).Promise, { tab, window });
		// (heard before the listener count starts: the simulator's own ear, not the page's; on the
		// window while capturing, as writing the document's content drops the document's listeners)
		const swaps: number[] = (tab.swaps = []);
		tab.swaps_by.set(tab.realm, swaps);
		const page_window = window as unknown as { __ogygia_moves?: () => string };
		tab.moves_by.set(tab.realm, () => {
			try {
				return page_window.__ogygia_moves?.() ?? '';
			} catch {
				return ''; // ok: a closed document's log may be gone with it; what was read stays counted
			}
		});
		const loop = this.#o.loop;
		window.addEventListener('og:before-swap', () => swaps.push(loop.now), { capture: true });
		// (the island load gate, as the document is parsed: still shut. Before ogygia's own listener,
		// which only asks for a frame)
		window.addEventListener(
			'DOMContentLoaded',
			() => {
				if (gate_open_early(page_window.__ogygia_moves?.() ?? ''))
					tab.early_gate = window.location.href;
			},
			{ capture: true }
		);
		// (a region's announcements, as the app hears them: bubbling up to the window, so one sent
		// without `bubbles` is heard by no one, as in a browser)
		const heard: Map<Element, Heard[]> = (tab.heard = new Map());
		const hear = (e: Event): void => {
			const el = e.target as Element;
			const type = e.type as Heard['type'];
			const at = loop.now;
			const entry = el.getAttribute('entry') ?? '';
			(window as unknown as { queueMicrotask(f: () => void): void }).queueMicrotask(() => {
				let list = heard.get(el);
				if (list === undefined) heard.set(el, (list = []));
				list.push({ type, at, entry, shown: own_text(el) });
			});
		};
		window.addEventListener('ogygia:hydrated', hear as never);
		window.addEventListener('ogygia:live', hear as never);
		// (the differential's ear, as the real-browser player's init script: test/differ.test.ts)
		Object.defineProperty(window, '__sim_heard', {
			value: (line: string) => tab.lifecycle.push(line),
			configurable: true
		});
		ear(window);
		this.#count_held(window, tab);
		const w = window as unknown as {
			addEventListener(
				type: string,
				fn: (e: { message?: string; reason?: unknown; error?: unknown }) => void
			): void;
			console: Record<string, (...a: unknown[]) => void>;
		};
		// (a document the tab has left says nothing: its scripts stop in a browser, and what still
		// settles here, a module linking over a closed window, is the DOM library's, not the app's)
		const shown = (): boolean => (tab.page.mainFrame.window as unknown) === window;
		w.addEventListener('error', (e) => {
			// (SIM_STACKS=1 says where it was thrown, to triage a seed; off, the trace is unchanged)
			const stack = STACKS ? `\n${String((e.error as Error | undefined)?.stack)}` : '';
			// (a thrown value with no `message`, as Kit's HttpError, gives an empty one: say the value)
			if (shown()) tab.errors.push(`error: ${e.message || String(e.error)}${stack}`);
		});
		// a script or stylesheet of this document that failed: happy-dom writes why to the page's
		// console and fires `error` on the element (which does not bubble: heard while capturing)
		(w as unknown as EventTarget).addEventListener(
			'error',
			(e) => {
				const el = e.target as Element | null;
				if (el === null || (el as unknown) === window || typeof el.getAttribute !== 'function')
					return;
				const why = this.#said.get(tab) ?? '';
				this.#said.delete(tab);
				if (shown()) this.#unloaded.add(tab.realm);
				if (shown())
					tab.errors.push(
						`error: <${el.localName}> ${el.getAttribute('src') ?? el.getAttribute('href') ?? ''} failed${why ? `: ${why}` : ''}`
					);
			},
			true
		);
		w.addEventListener('unhandledrejection', (e) => {
			const stack = STACKS ? `\n${String((e.reason as Error | undefined)?.stack)}` : '';
			if (!shown()) return;
			const line = `unhandled: ${String(e.reason)}`;
			if (KIT_BOOT_IMPORT_FAILED.test(line)) this.#unloaded.add(tab.realm);
			tab.errors.push(`${line}${stack}`);
		});
		// (happy-dom gives every document of a page the page's one console: each gets its own here,
		// so what a left document's code still says is told apart from the shown one's)
		const page_console = w.console;
		const own = Object.create(page_console) as Record<string, (...a: unknown[]) => void>;
		// (every other method runs on the page's console itself: happy-dom's reads its own private
		// fields, and called on this one it threw, `Cannot read private member #printer`, the first
		// time an island logged on a press)
		for (
			let p: object | null = page_console;
			p !== null && p !== Object.prototype;
			p = Object.getPrototypeOf(p)
		)
			for (const key of Object.getOwnPropertyNames(p)) {
				const f = (page_console as Record<string, unknown>)[key];
				if (key !== 'constructor' && typeof f === 'function' && !Object.hasOwn(own, key))
					own[key] = (...args: unknown[]) => f.apply(page_console, args);
			}
		for (const level of ['error', 'warn'] as const) {
			own[level] = (...args: unknown[]) => {
				if (!shown()) return;
				const line = `${level}: ${args.map((a) => (a instanceof Error || (a as { stack?: string })?.stack ? `${String(a)}\n${(a as Error).stack}` : String(a))).join(' ')}`;
				// (ogygia's own word that a chunk's dependency failed: the browser keeps it failed, and
				// no retry loads it until the page reloads, as a script that failed to load: #262)
				if (line.includes('/e/chunk_reload_needed') || KIT_BOOT_IMPORT_FAILED.test(line))
					this.#unloaded.add(tab.realm);
				tab.console.push(`${line}${STACKS ? `\n${new Error('said at').stack}` : ''}`);
				page_console[level]?.call(page_console, ...args);
			};
		}
		Object.defineProperty(window, 'console', { value: own, writable: true, configurable: true });
	}

	/**
	 * Counts what the document holds (`tab.held()`): listeners on its window and document (each
	 * type, listener and capture flag once, as the DOM keeps them), its platform's intervals, and its
	 * observers between `observe()` and `disconnect()`.
	 */
	#count_held(window: BrowserWindow, tab: Tab): void {
		/** Each listener's key, to its label. */
		const listeners = new Map<string, string>();
		/** Beside each `once` listener, the one that stops counting it once it has fired (the browser
		 *  lets it go then, with no `removeEventListener`), by the listener's key. */
		const spends = new Map<string, { spent: () => void; capture: boolean }>();
		const ids = new WeakMap<object, number>();
		let next = 0;
		const key = (type: string, fn: unknown, options: unknown): string => {
			const capture =
				typeof options === 'boolean' ? options : !!(options as { capture?: boolean })?.capture;
			if (typeof fn !== 'object' && typeof fn !== 'function') return '';
			let id = ids.get(fn as object);
			if (id === undefined) ids.set(fn as object, (id = ++next));
			return `${type} ${id} ${capture}`;
		};
		// (a listener's code, as a hash of its source: a closure made again each visit is the same
		// code each time, where a listener installed once for the document is code met once)
		const codes = new WeakMap<object, string>();
		const code_of = (fn: unknown): string => {
			if (typeof fn !== 'function') return 'object';
			let c = codes.get(fn);
			if (c === undefined)
				codes.set(fn, (c = hash(Function.prototype.toString.call(fn)).toString(36)));
			return c;
		};
		const doc = (window as unknown as { document: object }).document;
		for (const [name, target] of [
			['window', window],
			['document', doc]
		] as const) {
			const t = target as unknown as {
				addEventListener(type: string, fn: unknown, options?: unknown): void;
				removeEventListener(type: string, fn: unknown, options?: unknown): void;
			};
			// oxlint-disable-next-line typescript/unbound-method -- the tab's own, kept before the patch that lasts as long as its window; called with each call's own receiver
			const add = t.addEventListener;
			// oxlint-disable-next-line typescript/unbound-method -- the tab's own, kept before the patch that lasts as long as its window; called with each call's own receiver
			const remove = t.removeEventListener;
			t.addEventListener = function (type, fn, options) {
				// (a `once` listener or one with a signal lets itself go: counted while it may still fire)
				const k = key(type, fn, options);
				if (k)
					listeners.set(
						`${name} ${k}`,
						`${name} ${type} ${code_of(fn)}${SITES ? ` @ ${site()}` : ''}`
					);
				const signal = (options as { signal?: AbortSignal } | undefined)?.signal;
				signal?.addEventListener('abort', () => listeners.delete(`${name} ${k}`), { once: true });
				const out = add.call(this, type, fn, options);
				if (k && (options as { once?: boolean } | undefined)?.once === true) {
					const capture = !!(options as { capture?: boolean }).capture;
					const spent = () => {
						listeners.delete(`${name} ${k}`);
						spends.delete(`${name} ${k}`);
					};
					spends.set(`${name} ${k}`, { spent, capture });
					add.call(this, type, spent, { capture, once: true });
				}
				return out;
			};
			t.removeEventListener = function (type, fn, options) {
				const k = `${name} ${key(type, fn, options)}`;
				listeners.delete(k);
				const spend = spends.get(k);
				if (spend) {
					spends.delete(k);
					remove.call(this, type, spend.spent, { capture: spend.capture });
				}
				return remove.call(this, type, fn, options);
			};
		}
		const observing = new Set<object>();
		/** What each observer watches (an element; a PerformanceObserver watches none). */
		const watched = new WeakMap<object, { name: string; targets: Set<Element> }>();
		/** Each observer as its kind and its callback's code (the leak check's per-observer counts). */
		const made_by = new WeakMap<object, string>();
		const w = window as unknown as Record<string, unknown>;
		for (const name of [
			'IntersectionObserver',
			'MutationObserver',
			'ResizeObserver',
			'PerformanceObserver'
		]) {
			const Real = w[name] as (new (...a: unknown[]) => object) | undefined;
			if (typeof Real !== 'function') continue;
			const Counted = class extends Real {
				constructor(...a: unknown[]) {
					super(...a);
					made_by.set(this, `${name} ${code_of(a[0])}`);
				}
				observe(...a: unknown[]): unknown {
					observing.add(this);
					if (a[0] !== null && typeof a[0] === 'object' && 'isConnected' in a[0]) {
						let mine = watched.get(this);
						if (mine === undefined) watched.set(this, (mine = { name, targets: new Set() }));
						mine.targets.add(a[0] as Element);
					}
					return (Real.prototype as { observe(...a: unknown[]): unknown }).observe.apply(this, a);
				}
				unobserve(...a: unknown[]): unknown {
					watched.get(this)?.targets.delete(a[0] as Element);
					return (Real.prototype as { unobserve(...a: unknown[]): unknown }).unobserve.apply(
						this,
						a
					);
				}
				disconnect(): unknown {
					observing.delete(this);
					watched.delete(this);
					return (Real.prototype as { disconnect(): unknown }).disconnect.call(this);
				}
			};
			Object.defineProperty(Counted, 'name', { value: name });
			Object.defineProperty(window, name, { value: Counted, writable: true, configurable: true });
		}
		const p = tab.platform;
		const d = doc as unknown as {
			head: Element | null;
			getElementsByTagName(t: string): unknown[];
		};
		tab.held = () => ({
			listeners: listeners.size,
			intervals: p?.pending().filter((l) => l.startsWith('interval')).length ?? 0,
			observers: observing.size,
			head: d.head?.children.length ?? 0,
			// (a region counts, what it shows does not: a live query that failed on one visit and
			// shows its region on the next is not a leak, gen 25 seed 10; what a region shows is
			// judged against a fresh load by the MPA check)
			elements:
				d.getElementsByTagName('*').length -
				(d as unknown as Document).querySelectorAll('ogygia-region *').length
		});
		tab.listening = () => [...listeners.values()].sort();
		tab.watching = () => [...observing].map((o) => made_by.get(o) ?? 'observer').sort();
		tab.orphans = () => {
			const out: string[] = [];
			for (const o of observing) {
				const mine = watched.get(o);
				if (mine === undefined || mine.targets.size === 0) continue;
				const targets = [...mine.targets];
				if (targets.some((t) => t.isConnected)) continue;
				const t = targets[0];
				const id = t.getAttribute?.('id');
				out.push(
					`${mine.name} watching <${t.tagName?.toLowerCase() ?? t.nodeName}${id ? ` id="${id}"` : ''}>`
				);
			}
			return out.sort();
		};
		tab.observed = (name) => {
			const out = new Set<Element>();
			for (const o of observing) {
				const mine = watched.get(o);
				if (mine?.name === name) for (const t of mine.targets) out.add(t);
			}
			return [...out];
		};
	}

	/**
	 * A rejection nobody handled, from a promise of a tab's document's realm: the page's, as in a
	 * browser, which fires `unhandledrejection` on that window (the tab's listener records it, and
	 * ogygia's rules hear it). A vm context's promise reaches the host's process otherwise. A
	 * document the tab has left says nothing, even while the next one is still on its way (happy-dom
	 * replaced its window as the navigation started). False when no tab's document made it (the
	 * host's).
	 */
	reject_in_page(reason: unknown, promise: Promise<unknown>): boolean {
		const made = this.#by_promise.get(Object.getPrototypeOf(promise)?.constructor as object);
		if (made === undefined) return false;
		if ((made.tab.page.mainFrame.window as unknown) !== made.window) return true;
		const w = made.window as {
			Event: typeof Event;
			dispatchEvent(e: Event): boolean;
		};
		const e = new w.Event('unhandledrejection', { cancelable: true });
		Object.assign(e, { reason, promise });
		w.dispatchEvent(e);
		return true;
	}

	#find(window: BrowserWindow): Tab | undefined {
		// (by page: a window being replaced by a navigation is no longer, or not yet, the main frame's)
		const page = new WindowBrowserContext(window).getBrowserPage();
		for (const v of this.visitors)
			for (const t of v.tabs)
				if ((t.page.mainFrame.window as unknown) === window || t.page === page) return t;
		return undefined;
	}

	/** Opens a tab for `v` (blank until it goes somewhere). */
	/**
	 * The visitor looks at `tab`: it is shown, and each other tab of theirs goes behind it (one window,
	 * tabs in a row). A tab whose visibility changed hears `visibilitychange`; one shown again gets the
	 * animation frames it asked for while hidden. Whether `tab` was hidden.
	 */
	focus(v: Visitor, tab: Tab): boolean {
		const was_hidden = tab.hidden;
		for (const t of v.tabs) {
			const hidden = t !== tab;
			if (t.hidden === hidden) continue;
			t.hidden = hidden;
			this.#o.loop.note(`${t.name} ${hidden ? 'hidden' : 'shown'}`);
			const doc = t.page.mainFrame.document as unknown as Document;
			const view = doc.defaultView as (Window & typeof globalThis) | null;
			if (view) doc.dispatchEvent(new view.Event('visibilitychange'));
			if (!hidden) {
				t.seen.add(t.realm);
				t.platform?.shown();
				this.#layouts.get(t)?.shown();
			}
		}
		return was_hidden;
	}

	open(v: Visitor): Tab {
		const name = `tab-${++this.#tabs}`;
		const page = v.browser.newPage();
		const tab: Tab = {
			name,
			page,
			realm: `${name}#0`,
			documents: 0,
			navigations: 0,
			awaiting: false,
			before: null,
			started: null,
			errors: [],
			console: [],
			platform: null,
			hidden: false,
			seen: new Set(),
			framed: new Set(),
			owes_frame: () =>
				tab.platform?.waits_frame() === true || this.#layouts.get(tab)?.owes() === true,
			early_gate: null,
			held: () => ({ listeners: 0, intervals: 0, observers: 0, head: 0, elements: 0 }),
			listening: () => [],
			watching: () => [],
			orphans: () => [],
			observed: () => [],
			swaps: [],
			swaps_by: new Map(),
			heard: new Map(),
			lifecycle: [],
			moves_by: new Map(),
			said_by: new Map()
		};
		// (each line said is the document's that said it: one action can show several documents,
		// and a line is judged by its own document's faults; generated app 10, seed 78)
		for (const list of [tab.errors, tab.console]) {
			const push = list.push.bind(list);
			list.push = (...lines: string[]) => {
				for (const l of lines) tab.said_by.set(l, tab.realm);
				return push(...lines);
			};
		}
		v.tabs.push(tab);
		this.#windows.set(page.mainFrame.window, tab);
		on_navigation_start(page, (frame, go, type, by) => this.#start(tab, frame, go, type, by));
		// (happy-dom reports a failed script or stylesheet here, then fires `error` on its element:
		// the element's listener, in #arrive, says it with this text)
		const pc = page.console as unknown as Record<string, (...a: unknown[]) => void>;
		const error = pc.error;
		pc.error = (...args: unknown[]) => {
			this.#said.set(tab, args.map((a) => String(a)).join(' '));
			error.call(pc, ...args);
		};
		return tab;
	}

	/**
	 * Starts a hard navigation of `tab` (a typed URL, back, forward, reload). It needs the loop to run
	 * (its document and scripts come over the simulated network), so it is not awaited here: the
	 * world runs the loop, and the returned promise settles when the document has loaded.
	 */
	navigate(tab: Tab, how: 'goto' | 'back' | 'forward' | 'reload', path = '/'): Promise<void> {
		const page = tab.page;
		const go =
			how === 'goto'
				? page.goto(new URL(path, this.#o.origin).href)
				: how === 'back'
					? page.goBack()
					: how === 'forward'
						? page.goForward()
						: page.reload();
		// (a failed navigation is the tab's, said where it starts: `#start`)
		return go.then(() => {});
	}

	/**
	 * A navigation of `tab`'s main frame starts (`go`), the visitor's or the page's. One whose
	 * document has not come yet is called off by it, as a browser does: its document never comes
	 * (happy-dom wrote it over the newer page once its stalled body ended, under its own URL;
	 * palaestra seed 122), its requests' realm is never shown, and it never was an entry: happy-dom
	 * adds a navigation's entry as it starts, a browser once its document comes, so the history is
	 * put back as it was before it, and a back goes back from the page on screen (palaestra seed
	 * 20958: the router handed a click to the browser, and the visitor went back meanwhile). A back
	 * or forward (`by` entries) with no entry to go to, in the history as a browser keeps it, is no
	 * navigation: it calls nothing off (test/superseded-navigation.node.test.ts, #2117).
	 */
	#start(
		tab: Tab,
		frame: object,
		go: () => Promise<unknown>,
		type: NavigationType,
		by?: number
	): Promise<unknown> {
		if (by !== undefined) {
			const kept = tab.awaiting && tab.before !== null ? tab.before : save_history(frame);
			if (kept.items[kept.items.indexOf(kept.current) + by] === undefined)
				return Promise.resolve(null);
		}
		tab.started = { at: this.#o.loop.now, type };
		// a document whose answer came, not yet written: a browser shows it until the next one comes,
		// but happy-dom has one window per frame and would write it into the next page's, under that
		// page's URL (test/superseded-navigation.node.test.ts). The tab leaves it, as one it moved on from.
		if (this.#unwritten.has((frame as { window: object }).window)) this.#leave(tab);
		if (tab.awaiting && tab.before !== null) {
			this.#leave(tab);
			restore_history(frame, tab.before);
		}
		tab.awaiting = false;
		tab.before = null;
		const before = save_history(frame);
		const window = () => (frame as { window: unknown }).window;
		const shown = window();
		const mine = ++tab.navigations;
		const going = go();
		// (a new document is on its way when the frame's window was replaced: a step within the
		// document, a fragment or a `pushState` entry, replaces none)
		if (window() !== shown) {
			this.#claim(tab, window() as object);
			tab.awaiting = true;
			tab.before = before;
		}
		const end = () => {
			if (tab.navigations !== mine) return;
			tab.awaiting = false;
			tab.before = null;
		};
		// (a navigation that fails is the browser's to show, in place of the page: the tab's failed
		// navigation, whoever started it, never a rejection its starter hears; happy-dom's `location`
		// rethrows one once the page that set it was unloaded: test/navigation-fails.node.test.ts.
		// One called off says nothing: what called it off is the latest)
		return going.then(
			(done) => {
				end();
				return done;
			},
			(error: unknown) => {
				if (tab.navigations === mine)
					tab.errors.push(`navigation: ${error instanceof Error ? error.message : String(error)}`);
				end();
				return null;
			}
		);
	}

	/** The tab leaves the document it shows (it moves on, or closes): a browser unloads it, so its
	 *  tasks go with it and nothing on the network reaches it any more. */
	#leave(tab: Tab): void {
		const read = tab.moves_by.get(tab.realm);
		if (read !== undefined) {
			const final = read();
			tab.moves_by.set(tab.realm, () => final);
		}
		tab.platform?.end();
		this.#o.loop.drop(tab.realm);
		this.#o.collector?.drop_realm(tab.realm);
		this.#o.network.leave(tab.realm);
	}

	/** Closes `tab`: its document goes with it. */
	async close(v: Visitor, tab: Tab): Promise<void> {
		this.#leave(tab);
		v.tabs.splice(v.tabs.indexOf(tab), 1);
		// (a page closes once its documents finish, which happy-dom judges on the loop: run it)
		let closed = false;
		const closing = tab.page.close().then(() => {
			closed = true;
		});
		while (!closed && (await this.#o.loop.step()));
		// (a loop with nothing left before its horizon cannot finish the close: the world's end
		// closes the page on real time, with every browser; waiting here would wait forever)
		if (closed) await closing;
	}

	/** Closes every browser. */
	async end(): Promise<void> {
		for (const v of this.visitors) await v.browser.close();
	}
}
