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
	'app/h',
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
	'app/v',
	'app/w',
	'app/x'
])
	wire_loaders[path] = loader(path);

const { page_classes_for, page_values_ready, say_page_values, wire_classes_for } =
	await import('../../src/runtime/wire-classes.ts');
const { class_download_failure, class_given_up, give_up_class } =
	await import('../../src/class-downloads.ts');
const { runtime_session } = await import('../../src/runtime/session.ts');

/** A navigation's incoming document whose page seed is `text`. */
/** A page the router swapped in: the visit on screen from here on. */
function on_screen() {
	const visit = runtime_session.next_visit();
	runtime_session.reset(visit);
	return visit;
}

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
	document.dispatchEvent(new Event('og:after-swap'));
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
	expect(page_values_ready(region(''))).toBeNull();
	seed('[{"x":["app/c#1"]}]');
	document.dispatchEvent(new Event('og:after-swap'));
	await page_values_ready(region(''));
	expect(loaded).toEqual(['app/c']);
});

test('regions that wake while the page settles a class it holds load it once, through the page, never once each (#2289)', async () => {
	const said = vi.spyOn(console, 'error').mockImplementation(() => {});
	let online = false;
	const real = Object.getOwnPropertyDescriptor(Navigator.prototype, 'onLine')!;
	Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get: () => online });
	try {
		seed('[{"x":["app/s#1"]}]');
		document.dispatchEvent(new Event('og:after-swap'));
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
	const visit = on_screen();
	const doc = next_document('[{"x":["app/h#Stamp"],"y":["app/i#Stamp"]}]');
	await page_classes_for(doc, visit);
	expect(loaded).toEqual(expect.arrayContaining(['app/h', 'app/i']));
	expect(class_given_up('app/h#Stamp')).toBe(true);
	expect(class_given_up('app/i#Stamp'), 'it loaded: nothing to give up').toBe(false);
	expect(said, 'not before the page applies').not.toHaveBeenCalled();
	say_page_values(visit);
	await page_classes_for(doc, visit);
	say_page_values(visit);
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
	const visit = on_screen();
	await page_classes_for(next_document('[{"x":["app/l#A"],"y":["app/m#B"]}]'), visit);
	say_page_values(visit);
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
		const ready = page_classes_for(next_document('[{"x":["app/j#Stamp"]}]'), visit)!.then(
			() => (settled = true)
		);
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
		const ready = page_classes_for(next_document('[{"x":["app/k#Stamp"]}]'), visit)!;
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
	const next = on_screen();
	const loads = loaded.filter((p) => p === 'app/n').length;
	await page_classes_for(next_document('[{"x":["app/n#Stamp"]}]'), next);
	say_page_values(next);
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
	const ready = page_classes_for(next_document('[{"x":["app/o#Stamp"]}]'), visit)!;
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
		await page_classes_for(next_document('[{"x":["app/t#Stamp"]}]'), called_off);
		expect(class_given_up('app/t#Stamp'), 'given up, so its seed reads').toBe(true);
		called_off.scope.close();
		document.dispatchEvent(new Event('og:after-swap'));
		expect(said, 'a page that never showed says nothing').not.toHaveBeenCalled();

		const next = runtime_session.next_visit();
		await page_classes_for(next_document('[{"x":["app/u#Stamp"]}]'), next);
		expect(said, 'not before its swap').not.toHaveBeenCalled();
		runtime_session.reset(next);
		document.dispatchEvent(new Event('og:after-swap'));
		expect(said, 'said once it swapped in').toHaveBeenCalledTimes(1);
	} finally {
		said.mockRestore();
	}
});

test('a class given up for the tab by a navigation called off is said by the next page that holds it, once it swaps in (#2289)', async () => {
	const said = vi.spyOn(console, 'error').mockImplementation(() => {});
	try {
		failing.add('app/v');
		const doc = next_document('[{"x":["app/v#Stamp"]}]');
		const called_off = runtime_session.next_visit();
		await page_classes_for(doc, called_off);
		called_off.scope.close();
		document.dispatchEvent(new Event('og:after-swap'));
		expect(said, 'the page that never showed says nothing').not.toHaveBeenCalled();

		const next = runtime_session.next_visit();
		await page_classes_for(doc, next);
		runtime_session.reset(next);
		document.dispatchEvent(new Event('og:after-swap'));
		expect(said, 'the page that shows says it').toHaveBeenCalledTimes(1);
	} finally {
		said.mockRestore();
	}
});

test('a class given up for the tab is said once by each page that reads it: on A, then on D (#2289)', async () => {
	const said = vi.spyOn(console, 'error').mockImplementation(() => {});
	try {
		failing.add('app/w');
		const doc = next_document('[{"x":["app/w#Stamp"]}]');
		for (const page of ['A', 'D']) {
			const visit = runtime_session.next_visit();
			await page_classes_for(doc, visit);
			runtime_session.reset(visit);
			document.dispatchEvent(new Event('og:after-swap'));
			document.dispatchEvent(new Event('og:after-swap'));
			expect(said, `said once more on ${page}`).toHaveBeenCalledTimes(page === 'A' ? 1 : 2);
		}
	} finally {
		said.mockRestore();
	}
});

test('a soft refresh that gives a class up says it only once the refresh applies, and a refused one says nothing (#2289)', async () => {
	const said = vi.spyOn(console, 'error').mockImplementation(() => {});
	try {
		failing.add('app/x');
		const visit = on_screen();
		await page_classes_for(next_document('[{"x":["app/x#Stamp"]}]'), visit);
		expect(said, 'refused: its commit never runs, nothing is said').not.toHaveBeenCalled();
		say_page_values(visit);
		expect(said, 'applied: said once').toHaveBeenCalledTimes(1);
		say_page_values(visit);
		expect(said, 'and only once').toHaveBeenCalledTimes(1);
	} finally {
		said.mockRestore();
	}
});
