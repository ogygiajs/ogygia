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
	'app/q'
])
	wire_loaders[path] = loader(path);

const { page_classes_for, page_values_ready, wire_classes_for } =
	await import('../../src/runtime/wire-classes.ts');
const { class_download_failure, class_given_up, give_up_class } =
	await import('../../src/class-downloads.ts');
const { runtime_session } = await import('../../src/runtime/session.ts');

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
	await wire_classes_for(island);
	expect(loaded.sort()).toEqual(['app/d', 'app/e']);
});

test('the page seed is read again after a navigation swaps the page in', async () => {
	seed('{}');
	expect(wire_classes_for(region(''))).toBeNull();
	seed('[{"x":["app/c#1"]}]');
	document.dispatchEvent(new Event('og:after-swap'));
	await wire_classes_for(region(''));
	expect(loaded).toEqual(['app/c']);
});

test('a navigation’s seed settles its classes before it is read: one that fails with an answer is given up at once, said once with how it failed (#2289)', async () => {
	const said = vi.spyOn(console, 'error').mockImplementation(() => {});
	fail = 'app/h';
	const visit = runtime_session.next_visit();
	const doc = next_document('[{"x":["app/h#Stamp"],"y":["app/i#Stamp"]}]');
	await page_classes_for(doc, visit);
	expect(loaded).toEqual(expect.arrayContaining(['app/h', 'app/i']));
	expect(class_given_up('app/h#Stamp')).toBe(true);
	expect(class_given_up('app/i#Stamp'), 'it loaded: nothing to give up').toBe(false);
	await page_classes_for(doc, visit);
	expect(said).toHaveBeenCalledTimes(1);
	const error = said.mock.calls[0]![0] as Error & { code: string };
	expect(error.code).toBe('transportable_class_missing');
	// (no boot here to word it: the code's link, with how it failed)
	expect(error.message).toContain('failure=failed');
	said.mockRestore();
	visit.scope.close();
});

test('each class a page value holds has its own tries: two that fail are each given up and said (#2289)', async () => {
	const said = vi.spyOn(console, 'error').mockImplementation(() => {});
	failing.add('app/l').add('app/m');
	const visit = runtime_session.next_visit();
	await page_classes_for(next_document('[{"x":["app/l#A"],"y":["app/m#B"]}]'), visit);
	expect(class_given_up('app/l#A')).toBe(true);
	expect(class_given_up('app/m#B')).toBe(true);
	expect(said).toHaveBeenCalledTimes(2);
	said.mockRestore();
	visit.scope.close();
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
	const next = runtime_session.next_visit();
	const loads = loaded.filter((p) => p === 'app/n').length;
	await page_classes_for(next_document('[{"x":["app/n#Stamp"]}]'), next);
	expect(loaded.filter((p) => p === 'app/n').length, 'loaded again').toBeGreaterThan(loads);
	expect(said, 'said for the next page').toHaveBeenCalledTimes(1);
	before.scope.close();
	next.scope.close();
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
