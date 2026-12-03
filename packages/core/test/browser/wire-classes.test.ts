// The transportable classes an island needs, loaded before it decodes its props
// (runtime/wire-classes.ts). Its own file: the class loaders are read once, when the module loads.
import { afterEach, expect, test, vi } from 'vitest';
import { wire_loaders } from '../_stubs/region.transportables.ts';

const loaded: string[] = [];
let fail: string | null = null;
const failing = new Set<string>();
const slow = new Set<string>();
const loader = (path: string) =>
	[
		async () => {
			loaded.push(path);
			if (slow.has(path)) await new Promise((r) => setTimeout(r, 200));
			if (fail === path || failing.has(path)) throw new Error(`${path} did not download`);
		},
		null,
		import.meta.url
	] as const;
for (const path of [
	'app/a',
	'app/b',
	'app/c',
	'app/d',
	'app/e',
	'app/f',
	'app/g',
	'app/i',
	'app/j',
	'app/k',
	'app/l',
	'app/m',
	'app/n',
	'app/o',
	'app/p',
	'app/q',
	'app/r',
	'app/s',
	'app/t',
	'app/u',
	'app/x',
	'app/y',
	'app/z',
	'app/ee',
	'app/ff',
	'app/gg',
	'app/ii',
	'app/jj'
])
	wire_loaders[path] = loader(path);

/** A class module whose file came and whose code threw as it ran: not a failed download. */
const throws_as_it_runs = (path: string) =>
	[
		async () => {
			loaded.push(path);
			throw new RangeError(`${path} threw as it ran`);
		},
		'/throws-as-it-runs-2326.js',
		import.meta.url
	] as const;
wire_loaders['app/mm'] = throws_as_it_runs('app/mm');

/** A class module that knows its file, and whose download gets an answer, a 404: its fresh-URL
 *  retry asks the test server for a file it does not have. */
const answered = (path: string) =>
	[
		async () => {
			loaded.push(path);
			throw new TypeError(
				`Failed to fetch dynamically imported module: ${location.origin}/no-such-class-2289.js`
			);
		},
		'/no-such-class-2289.js',
		import.meta.url
	] as const;
for (const path of ['app/h', 'app/v', 'app/w', 'app/bb', 'app/cc', 'app/dd'])
	wire_loaders[path] = answered(path);

/** A class module that shares its chunk: its loader knows no file, and its import fails. */
const shares_chunk = (path: string) =>
	[
		async () => {
			loaded.push(path);
			throw new TypeError(
				`Failed to fetch dynamically imported module: ${location.origin}/shared-chunk.js`
			);
		},
		null,
		import.meta.url
	] as const;
for (const path of ['app/aa', 'app/hh']) wire_loaders[path] = shares_chunk(path);

const { given_up_failure, page_applied, page_classes_for, page_values_ready, wire_classes_for } =
	await import('../../src/runtime/wire-classes.ts');
const { class_download_failure, class_given_up, give_up_class, note_class_download } =
	await import('../../src/class-downloads.ts');
const { runtime_session } = await import('../../src/runtime/session.ts');

/** A page the router swapped in: the visit on screen from here on. */
function on_screen() {
	const visit = runtime_session.next_visit();
	runtime_session.reset(visit);
	return visit;
}

/** The router's swap of a navigation's page `visit`: it is on screen, and applies what it read. */
function swap_in(visit: ReturnType<typeof runtime_session.next_visit>): void {
	runtime_session.reset(visit);
	document.dispatchEvent(new Event('og:after-swap'));
}

/** A navigation's incoming document whose page seed is `text`. */
function next_document(text: string): Document {
	const doc = document.implementation.createHTMLDocument('next');
	const s = doc.createElement('script');
	s.type = 'application/ogygia-page';
	s.textContent = text;
	doc.body.append(s);
	return doc;
}

/** A region whose props sidecar names `classes`. */
function region(classes: string): Element {
	const host = document.createElement('div');
	const el = document.createElement('ogygia-region');
	const sidecar = document.createElement('script');
	sidecar.type = 'application/json';
	sidecar.setAttribute('data-ogygia-props', '');
	if (classes) sidecar.setAttribute('data-og-wire', classes);
	sidecar.textContent = '{}';
	host.append(el, sidecar);
	document.body.append(host);
	return el;
}

function seed(text: string): void {
	for (const s of document.querySelectorAll('script[type="application/ogygia-page"]')) s.remove();
	const s = document.createElement('script');
	s.type = 'application/ogygia-page';
	s.textContent = text;
	document.body.append(s);
}

afterEach(() => {
	document.body.replaceChildren();
	fail = null;
	loaded.length = 0;
});

test('a class module loads once, however many islands need it', async () => {
	await wire_classes_for(region('app/a'));
	await wire_classes_for(region('app/a'));
	expect(loaded).toEqual(['app/a']);
});

test('a class module that fails to download lets the wake go on: its decode then says which is missing', async () => {
	fail = 'app/b';
	await expect(wire_classes_for(region('app/b'))).resolves.toBeDefined();
	expect(loaded).toContain('app/b');
});

test('a class module that fails to download is noted, so its decode’s error carries the failure as its cause (#2280)', async () => {
	fail = 'app/g';
	await wire_classes_for(region('app/g'));
	const failure = class_download_failure('app/g#Thing');
	expect(failure).toBeInstanceOf(Error);
	expect((failure as Error).message).toBe('app/g did not download');
	fail = null;
	await wire_classes_for(region('app/g'));
	expect(class_download_failure('app/g#Thing'), 'it loaded: nothing is kept').toBeUndefined();
});

test('a class module that failed is not kept: the next wake that needs it loads it afresh', async () => {
	fail = 'app/f';
	await wire_classes_for(region('app/f'));
	const failed = loaded.filter((p) => p === 'app/f').length;
	fail = null;
	await wire_classes_for(region('app/f'));
	expect(loaded.filter((p) => p === 'app/f')).toHaveLength(failed + 1);
	await wire_classes_for(region('app/f'));
	expect(loaded.filter((p) => p === 'app/f')).toHaveLength(failed + 1);
});

test('the context an island reads loads its classes: a provide around it and the page’s context root', async () => {
	seed('{}');
	on_screen();
	const provide = document.createElement('ogygia-provide');
	const payload = document.createElement('script');
	payload.type = 'application/json';
	payload.setAttribute('data-ogygia-provide', '');
	payload.textContent = '[{"v":["app/d#1"]}]';
	provide.append(payload);
	const root = document.createElement('script');
	root.type = 'application/json';
	root.setAttribute('data-ogygia-provide-page', '');
	root.textContent = '[{"v":["app/e#1"]}]';
	document.body.append(root, provide);
	const island = region('');
	provide.append(island.parentElement!);
	expect(wire_classes_for(island), 'none in its own props').toBeNull();
	await page_values_ready(island);
	expect(loaded.sort()).toEqual(['app/d', 'app/e']);
});

test('the page seed is read again after a navigation swaps the page in', async () => {
	seed('{}');
	on_screen();
	expect(page_values_ready(region(''))).toBeNull();
	seed('[{"x":["app/c#1"]}]');
	on_screen();
	await page_values_ready(region(''));
	expect(loaded).toEqual(['app/c']);
});

test('a soft refresh’s seed classes are the page’s once it applies: a region whose props hold one leaves it to the page (#2289)', async () => {
	seed('[{"x":["app/c#1"]}]');
	const visit = on_screen();
	expect(wire_classes_for(region('app/c')), 'the live seed holds it').toBeNull();
	const refreshed = next_document('[{"x":["app/z#1"]}]');
	await page_classes_for(refreshed, visit, 'refresh');
	expect(wire_classes_for(region('app/z')), 'not yet: the refresh has not applied').not.toBeNull();
	page_applied(visit, refreshed);
	expect(wire_classes_for(region('app/z')), 'the refreshed seed holds it now').toBeNull();
});

test('a class module whose load, out when the tab gave it up, then works clears the give-up (#2289)', async () => {
	slow.add('app/y');
	const out = wire_classes_for(region('app/y'));
	give_up_class('app/y#Stamp', 'failed', null);
	expect(class_given_up('app/y#Stamp')).toBe(true);
	await out;
	expect(class_given_up('app/y#Stamp'), 'the load cleared it').toBe(false);
});

test('regions that wake while the page settles a class it holds load it once, through the page, never once each (#2289)', async () => {
	const said = vi.spyOn(console, 'error').mockImplementation(() => {});
	let online = false;
	const real = Object.getOwnPropertyDescriptor(Navigator.prototype, 'onLine')!;
	Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get: () => online });
	try {
		seed('[{"x":["app/s#1"]}]');
		on_screen();
		fail = 'app/s';
		const first = region('');
		expect(wire_classes_for(first), 'nothing of its own to load').toBeNull();
		const ready = page_values_ready(first)!;
		await new Promise((r) => setTimeout(r, 300));
		const tried = loaded.filter((p) => p === 'app/s').length;
		for (let i = 0; i < 5; i++) {
			const later = region('');
			expect(wire_classes_for(later), 'nothing of its own to load').toBeNull();
			void page_values_ready(later);
		}
		await new Promise((r) => setTimeout(r, 300));
		expect(
			loaded.filter((p) => p === 'app/s'),
			'no load of their own'
		).toHaveLength(tried);
		fail = null;
		online = true;
		window.dispatchEvent(new Event('online'));
		await ready;
		expect(
			loaded.filter((p) => p === 'app/s'),
			'one more, the page’s'
		).toHaveLength(tried + 1);
	} finally {
		Object.defineProperty(Navigator.prototype, 'onLine', real);
		said.mockRestore();
	}
});

test('a navigation’s seed settles its classes before it is read: one that fails with an answer is given up at once, said once with how it failed (#2289)', async () => {
	const said = vi.spyOn(console, 'error').mockImplementation(() => {});
	fail = 'app/h';
	const visit = runtime_session.next_visit();
	const doc = next_document('[{"x":["app/h#Stamp"],"y":["app/i#Stamp"]}]');
	await page_classes_for(doc, visit, 'navigation');
	expect(loaded).toEqual(expect.arrayContaining(['app/h', 'app/i']));
	expect(class_given_up('app/h#Stamp')).toBe(true);
	expect(class_given_up('app/i#Stamp'), 'it loaded: nothing to give up').toBe(false);
	expect(said, 'not before the page applies').not.toHaveBeenCalled();
	swap_in(visit);
	await page_classes_for(doc, visit, 'refresh');
	page_applied(visit, doc);
	expect(said, 'once for its page').toHaveBeenCalledTimes(1);
	const error = said.mock.calls[0]![0] as Error & { code: string };
	expect(error.code).toBe('transportable_class_missing');
	// (no boot here to word it: the code's link, with how it failed)
	expect(error.message).toContain('failure=failed');
	said.mockRestore();
});

test('each class a page value holds has its own tries: two that fail are each given up and said (#2289)', async () => {
	const said = vi.spyOn(console, 'error').mockImplementation(() => {});
	failing.add('app/l').add('app/m');
	const visit = runtime_session.next_visit();
	await page_classes_for(next_document('[{"x":["app/l#A"],"y":["app/m#B"]}]'), visit, 'navigation');
	swap_in(visit);
	expect(class_given_up('app/l#A')).toBe(true);
	expect(class_given_up('app/m#B')).toBe(true);
	expect(said).toHaveBeenCalledTimes(2);
	said.mockRestore();
});

test('while the browser is offline a page value’s class is never given up: it waits for the network, then loads (#2289)', async () => {
	const said = vi.spyOn(console, 'error').mockImplementation(() => {});
	let online = false;
	const real = Object.getOwnPropertyDescriptor(Navigator.prototype, 'onLine')!;
	Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get: () => online });
	try {
		fail = 'app/j';
		const visit = runtime_session.next_visit();
		let settled = false;
		const ready = page_classes_for(
			next_document('[{"x":["app/j#Stamp"]}]'),
			visit,
			'navigation'
		)!.then(() => (settled = true));
		await new Promise((r) => setTimeout(r, 800));
		expect(settled, 'it waits while offline').toBe(false);
		expect(class_given_up('app/j#Stamp')).toBe(false);
		fail = null;
		online = true;
		window.dispatchEvent(new Event('online'));
		await ready;
		expect(class_download_failure('app/j#Stamp'), 'it loaded').toBeUndefined();
		expect(class_given_up('app/j#Stamp')).toBe(false);
		expect(said).not.toHaveBeenCalled();
		visit.scope.close();
	} finally {
		Object.defineProperty(Navigator.prototype, 'onLine', real);
		said.mockRestore();
	}
});

test('a page value’s class waiting for the network stops when its page ends: no load after it, nothing given up (#2289)', async () => {
	const said = vi.spyOn(console, 'error').mockImplementation(() => {});
	let online = false;
	const real = Object.getOwnPropertyDescriptor(Navigator.prototype, 'onLine')!;
	Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get: () => online });
	try {
		fail = 'app/k';
		const visit = runtime_session.next_visit();
		const ready = page_classes_for(next_document('[{"x":["app/k#Stamp"]}]'), visit, 'navigation')!;
		await new Promise((r) => setTimeout(r, 300));
		const before = loaded.filter((p) => p === 'app/k').length;
		visit.scope.close();
		await ready;
		online = true;
		window.dispatchEvent(new Event('online'));
		await new Promise((r) => setTimeout(r, 300));
		expect(loaded.filter((p) => p === 'app/k')).toHaveLength(before);
		expect(class_given_up('app/k#Stamp')).toBe(false);
		expect(said).not.toHaveBeenCalled();
	} finally {
		Object.defineProperty(Navigator.prototype, 'onLine', real);
		said.mockRestore();
	}
});

test('a class the page before gave up as dropped is tried afresh by the next page, at once, and said for it (#2289)', async () => {
	const said = vi.spyOn(console, 'error').mockImplementation(() => {});
	failing.add('app/n');
	const before = runtime_session.next_visit();
	give_up_class('app/n#Stamp', 'dropped', before.scope);
	const next = runtime_session.next_visit();
	const loads = loaded.filter((p) => p === 'app/n').length;
	await page_classes_for(next_document('[{"x":["app/n#Stamp"]}]'), next, 'navigation');
	swap_in(next);
	expect(loaded.filter((p) => p === 'app/n').length, 'loaded again').toBeGreaterThan(loads);
	expect(said, 'said for the next page').toHaveBeenCalledTimes(1);
	before.scope.close();
	said.mockRestore();
});

test('a page that ends while its class loads gives nothing up and says nothing (#2289)', async () => {
	const said = vi.spyOn(console, 'error').mockImplementation(() => {});
	slow.add('app/o');
	failing.add('app/o');
	const visit = runtime_session.next_visit();
	const ready = page_classes_for(next_document('[{"x":["app/o#Stamp"]}]'), visit, 'navigation')!;
	await new Promise((r) => setTimeout(r, 50));
	visit.scope.close();
	await ready;
	expect(class_given_up('app/o#Stamp')).toBe(false);
	expect(said).not.toHaveBeenCalled();
	said.mockRestore();
});

test('a region whose page ends while its values settle settles them again for the page on screen (#2289)', async () => {
	const said = vi.spyOn(console, 'error').mockImplementation(() => {});
	let online = false;
	const real = Object.getOwnPropertyDescriptor(Navigator.prototype, 'onLine')!;
	Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get: () => online });
	try {
		const root = document.createElement('script');
		root.type = 'application/json';
		root.setAttribute('data-ogygia-provide-page', '');
		root.textContent = '[{"v":["app/p#1"]}]';
		document.body.append(root);
		const island = region('');
		fail = 'app/p';
		const ready = page_values_ready(island)!;
		await new Promise((r) => setTimeout(r, 200));
		root.textContent = '[{"v":["app/q#1"]}]';
		failing.add('app/q');
		online = true;
		runtime_session.reset(runtime_session.next_visit());
		await ready;
		expect(class_given_up('app/q#1'), 'the page on screen settled its own class').toBe(true);
	} finally {
		Object.defineProperty(Navigator.prototype, 'onLine', real);
		said.mockRestore();
	}
});

test('a region the navigation took off the page while its values settled settles nothing for the next page: nothing loads, nothing is said (#2289)', async () => {
	const said = vi.spyOn(console, 'error').mockImplementation(() => {});
	let online = false;
	const real = Object.getOwnPropertyDescriptor(Navigator.prototype, 'onLine')!;
	Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get: () => online });
	try {
		const provide = document.createElement('ogygia-provide');
		const payload = document.createElement('script');
		payload.type = 'application/json';
		payload.setAttribute('data-ogygia-provide', '');
		payload.textContent = '[{"v":["app/r#1"]}]';
		provide.append(payload);
		document.body.append(provide);
		const island = region('');
		provide.append(island.parentElement!);
		fail = 'app/r';
		const ready = page_values_ready(island)!;
		await new Promise((r) => setTimeout(r, 200));
		const tried = loaded.filter((p) => p === 'app/r').length;
		provide.remove();
		online = true;
		runtime_session.reset(runtime_session.next_visit());
		await ready;
		await new Promise((r) => setTimeout(r, 300));
		expect(
			loaded.filter((p) => p === 'app/r'),
			'no load for the next page'
		).toHaveLength(tried);
		expect(class_given_up('app/r#1')).toBe(false);
		expect(said).not.toHaveBeenCalled();
	} finally {
		Object.defineProperty(Navigator.prototype, 'onLine', real);
		said.mockRestore();
	}
});

test('a navigation’s page gives a class up before it commits: said only once the page swaps in, never when the navigation is called off (#2289)', async () => {
	const said = vi.spyOn(console, 'error').mockImplementation(() => {});
	try {
		failing.add('app/t').add('app/u');
		const called_off = runtime_session.next_visit();
		await page_classes_for(next_document('[{"x":["app/t#Stamp"]}]'), called_off, 'navigation');
		expect(class_given_up('app/t#Stamp'), 'given up, so its seed reads').toBe(true);
		called_off.scope.close();
		document.dispatchEvent(new Event('og:after-swap'));
		expect(said, 'a page that never showed says nothing').not.toHaveBeenCalled();

		const next = runtime_session.next_visit();
		await page_classes_for(next_document('[{"x":["app/u#Stamp"]}]'), next, 'navigation');
		expect(said, 'not before its swap').not.toHaveBeenCalled();
		runtime_session.reset(next);
		document.dispatchEvent(new Event('og:after-swap'));
		expect(said, 'said once it swapped in').toHaveBeenCalledTimes(1);
	} finally {
		said.mockRestore();
	}
});

test('a navigation called off leaves no give-up, even for a class whose download got an answer: the next page that holds it tries it and says it (#2289)', async () => {
	const said = vi.spyOn(console, 'error').mockImplementation(() => {});
	try {
		const doc = next_document('[{"x":["app/v#Stamp"]}]');
		const called_off = runtime_session.next_visit();
		await page_classes_for(doc, called_off, 'navigation');
		const on_called_off = loaded.filter((p) => p === 'app/v').length;
		expect(on_called_off, 'the called-off page tried it').toBeGreaterThan(0);
		called_off.scope.close();
		document.dispatchEvent(new Event('og:after-swap'));
		expect(said, 'the page that never showed says nothing').not.toHaveBeenCalled();
		expect(class_given_up('app/v#Stamp'), 'and leaves no give-up').toBe(false);

		const next = runtime_session.next_visit();
		await page_classes_for(doc, next, 'navigation');
		expect(class_given_up('app/v#Stamp'), 'the next page tried it again, and gave it up anew').toBe(
			true
		);
		runtime_session.reset(next);
		document.dispatchEvent(new Event('og:after-swap'));
		expect(said, 'the page that shows says it').toHaveBeenCalledTimes(1);
	} finally {
		said.mockRestore();
	}
});

test('a class given up for the tab is said once by each page that reads it, on A then on D, and D downloads nothing (#2289)', async () => {
	const said = vi.spyOn(console, 'error').mockImplementation(() => {});
	try {
		const doc = next_document('[{"x":["app/w#Stamp"]}]');
		const downloads: number[] = [];
		for (const page of ['A', 'D']) {
			const visit = runtime_session.next_visit();
			await page_classes_for(doc, visit, 'navigation');
			downloads.push(loaded.filter((p) => p === 'app/w').length);
			runtime_session.reset(visit);
			document.dispatchEvent(new Event('og:after-swap'));
			document.dispatchEvent(new Event('og:after-swap'));
			expect(said, `said once more on ${page}`).toHaveBeenCalledTimes(page === 'A' ? 1 : 2);
		}
		const error = said.mock.calls[0]![0] as Error;
		expect(error.message, 'its download got an answer: the tab gives it up').toContain(
			'though its download got an answer'
		);
		expect(downloads[0], 'A tried it').toBeGreaterThan(0);
		expect(downloads[1], 'D asked for nothing more').toBe(downloads[0]);
	} finally {
		said.mockRestore();
	}
});

test('a class module whose loader cannot tell how its download went is given up at once, for its page only, worded so (#2289)', async () => {
	const said = vi.spyOn(console, 'error').mockImplementation(() => {});
	try {
		const visit = runtime_session.next_visit();
		const started = performance.now();
		await page_classes_for(next_document('[{"x":["app/aa#Stamp"]}]'), visit, 'navigation');
		expect(performance.now() - started, 'no backoff: no try could heal it').toBeLessThan(400);
		expect(
			loaded.filter((p) => p === 'app/aa'),
			'one load (2 asks)'
		).toHaveLength(2);
		swap_in(visit);
		expect(said).toHaveBeenCalledTimes(1);
		const message = (said.mock.calls[0]![0] as Error).message;
		expect(message).toContain('it did not load on any try');
		expect(message).not.toContain('got an answer');
		expect(message).not.toContain('no response');
		expect(class_given_up('app/aa#Stamp'), 'given up for its page').toBe(true);
		on_screen();
		expect(class_given_up('app/aa#Stamp'), 'not for the next page').toBe(false);
	} finally {
		said.mockRestore();
	}
});

test('a refused soft refresh leaves no give-up on the page: a region whose own props hold that class is not failed at once for it (#2289)', async () => {
	const said = vi.spyOn(console, 'error').mockImplementation(() => {});
	try {
		const visit = on_screen();
		const refused = next_document('[{"x":["app/cc#Stamp"]}]');
		await page_classes_for(refused, visit, 'refresh');
		expect(class_given_up('app/cc#Stamp'), 'the refresh gave it up').toBe(true);
		expect(class_given_up('app/cc#Stamp', visit.scope), 'not the page’s: the refresh’s own').toBe(
			false
		);
		expect(
			given_up_failure(class_download_failure('app/cc#Stamp')),
			'a region whose props hold it tries its own way'
		).toBe(false);
		const next_refresh = next_document('{}');
		await page_classes_for(next_refresh, visit, 'refresh');
		expect(
			class_given_up('app/cc#Stamp'),
			'a newer refresh took over: the refused one’s is gone'
		).toBe(false);
		expect(said).not.toHaveBeenCalled();
	} finally {
		said.mockRestore();
	}
});

test('a soft refresh keeps its give-ups to itself until it applies: a region reading on the page meanwhile says none of them (#2289)', async () => {
	const said = vi.spyOn(console, 'error').mockImplementation(() => {});
	try {
		seed('[{"x":["app/c#1"]}]');
		const visit = on_screen();
		const refresh = next_document('[{"x":["app/bb#Stamp"]}]');
		await page_classes_for(refresh, visit, 'refresh');
		expect(class_given_up('app/bb#Stamp'), 'the refresh gave it up').toBe(true);
		await page_values_ready(region(''));
		expect(said, 'a region read on the page: not the refresh’s to say').not.toHaveBeenCalled();
		page_applied(visit, refresh);
		expect(said, 'said once the refresh applies').toHaveBeenCalledTimes(1);
	} finally {
		said.mockRestore();
	}
});

test('a region whose own props hold a class the tab gave up downloads nothing for it: it fails at once (#2289)', async () => {
	on_screen();
	failing.add('app/ee');
	await wire_classes_for(region('app/ee'));
	const tried = loaded.filter((p) => p === 'app/ee').length;
	give_up_class('app/ee#Stamp', 'failed', null);
	expect(wire_classes_for(region('app/ee')), 'nothing to load').toBeNull();
	expect(
		loaded.filter((p) => p === 'app/ee'),
		'nothing asked for'
	).toHaveLength(tried);
	expect(given_up_failure(class_download_failure('app/ee#Stamp')), 'it fails at once').toBe(true);
});

test('a class its page already gave up is not loaded again by a later settle on that page (#2289)', async () => {
	seed('[{"x":["app/ff#1"]}]');
	const visit = on_screen();
	give_up_class('app/ff#1', 'unknown', visit.scope);
	await page_values_ready(region(''));
	expect(
		loaded.filter((p) => p === 'app/ff'),
		'nothing asked for'
	).toHaveLength(0);
});

test('a soft refresh and the page do not download one class at once: the second waits for the first’s settle (#2289)', async () => {
	const said = vi.spyOn(console, 'error').mockImplementation(() => {});
	let online = false;
	const real = Object.getOwnPropertyDescriptor(Navigator.prototype, 'onLine')!;
	Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get: () => online });
	try {
		seed('[{"x":["app/gg#1"]}]');
		const visit = on_screen();
		fail = 'app/gg';
		const page = page_values_ready(region(''))!;
		await new Promise((r) => setTimeout(r, 200));
		const tried = loaded.filter((p) => p === 'app/gg').length;
		const refresh = page_classes_for(next_document('[{"x":["app/gg#1"]}]'), visit, 'refresh')!;
		await new Promise((r) => setTimeout(r, 300));
		expect(
			loaded.filter((p) => p === 'app/gg'),
			'the refresh waits for the page’s settle'
		).toHaveLength(tried);
		fail = null;
		online = true;
		window.dispatchEvent(new Event('online'));
		await Promise.all([page, refresh]);
	} finally {
		Object.defineProperty(Navigator.prototype, 'onLine', real);
		said.mockRestore();
	}
});

test('a give-up the page owes but has not said yet is not said once a load mended the module (#2289)', async () => {
	const said = vi.spyOn(console, 'error').mockImplementation(() => {});
	try {
		seed('[{"x":["app/dd#1"]}]');
		const visit = on_screen();
		await page_classes_for(document, visit, 'facts');
		expect(said, 'owed, not said yet').not.toHaveBeenCalled();
		note_class_download('app/dd', undefined);
		page_applied(visit);
		expect(said, 'the module loaded since: nothing to say').not.toHaveBeenCalled();
	} finally {
		said.mockRestore();
	}
});

test('a soft refresh honors its page’s give-up: it downloads nothing for the class and says nothing new (#2289)', async () => {
	const said = vi.spyOn(console, 'error').mockImplementation(() => {});
	try {
		seed('[{"x":["app/hh#1"]}]');
		const visit = on_screen();
		await page_values_ready(region(''));
		expect(class_given_up('app/hh#1', visit.scope), 'the page gave it up').toBe(true);
		expect(said, 'and said it').toHaveBeenCalledTimes(1);
		const tried = loaded.filter((p) => p === 'app/hh').length;
		const refreshed = next_document('[{"x":["app/hh#1"]}]');
		await page_classes_for(refreshed, visit, 'refresh');
		page_applied(visit, refreshed);
		expect(
			loaded.filter((p) => p === 'app/hh'),
			'the refresh downloads nothing'
		).toHaveLength(tried);
		expect(said, 'nothing new said').toHaveBeenCalledTimes(1);
		expect(class_given_up('app/hh#1', visit.scope), 'still given up for the page').toBe(true);
	} finally {
		said.mockRestore();
	}
});

test('a soft refresh that gives a class up says it only once the refresh applies, and a refused one says nothing (#2289)', async () => {
	const said = vi.spyOn(console, 'error').mockImplementation(() => {});
	try {
		failing.add('app/x');
		const visit = on_screen();
		const refused = next_document('[{"x":["app/x#Stamp"]}]');
		await page_classes_for(refused, visit, 'refresh');
		page_applied(visit);
		expect(said, 'refused: its commit never runs, nothing is said').not.toHaveBeenCalled();
		const applied = next_document('[{"x":["app/x#Stamp"]}]');
		await page_classes_for(applied, visit, 'refresh');
		page_applied(visit, applied);
		expect(said, 'applied: said once').toHaveBeenCalledTimes(1);
		page_applied(visit, applied);
		expect(said, 'and only once').toHaveBeenCalledTimes(1);
	} finally {
		said.mockRestore();
	}
});

test('a class module whose code throws as it runs is given up at once for the tab, said as a module that threw, never as a download that got an answer (#2326)', async () => {
	const said = vi.spyOn(console, 'error').mockImplementation(() => {});
	try {
		seed('[{"x":["app/mm#Stamp"]}]');
		const visit = on_screen();
		await page_values_ready(region(''));
		expect(class_given_up('app/mm#Stamp', null), 'for the tab: no try heals code').toBe(true);
		expect(said).toHaveBeenCalledTimes(1);
		const error = said.mock.calls[0]![0] as Error & { code: string };
		expect(error.code).toBe('transportable_class_missing');
		expect(error.message).toContain('failure=threw');
		expect(said.mock.calls[0]![1], 'its cause is what the module threw').toBeInstanceOf(RangeError);
		visit.scope.close();
	} finally {
		said.mockRestore();
	}
});

test('a region that wakes during a soft refresh downloads nothing more for a class the refresh just gave up: the page takes the refresh’s tries, and says it once (#2326)', async () => {
	const said = vi.spyOn(console, 'error').mockImplementation(() => {});
	try {
		failing.add('app/ii');
		seed('[{"x":["app/ii#1"]}]');
		const visit = on_screen();
		const refreshed = next_document('[{"x":["app/ii#1"]}]');
		await page_classes_for(refreshed, visit, 'refresh');
		const tried = loaded.filter((p) => p === 'app/ii').length;
		expect(tried, 'the refresh tried it').toBeGreaterThan(0);
		await page_values_ready(region(''));
		expect(
			loaded.filter((p) => p === 'app/ii'),
			'the page downloads nothing more'
		).toHaveLength(tried);
		expect(class_given_up('app/ii#1', visit.scope), 'given up for the page').toBe(true);
		page_applied(visit, refreshed);
		expect(said, 'said once, for the page').toHaveBeenCalledTimes(1);
	} finally {
		said.mockRestore();
	}
});

test('page facts settle the classes their own text holds, not only the seed’s, before they are read (#2303)', async () => {
	seed('{}');
	const visit = on_screen();
	visit.facts.push(
		'[{"stamp":1},["OgygiaRef",2],{"k":3,"i":4,"t":5,"d":6},"wire","w1","app/jj#Stamp","x"]'
	);
	try {
		await page_classes_for(document, visit, 'facts');
		expect(loaded, 'the fact’s class').toContain('app/jj');
	} finally {
		visit.facts.length = 0;
	}
});
