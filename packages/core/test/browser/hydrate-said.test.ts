// What a hydrate that met drift says, and where: the region's attribute, the devtools event, the
// `regionMismatched` hook, and the dev console. A heal (the server copy put back), a conflict (a web
// component's own nodes removed), a recovery (Svelte threw the server DOM away).
// (devtools on for this file: the gate is read off the global when the module is first imported)
import { afterEach, beforeAll, beforeEach, expect, inject, test, vi } from 'vitest';
import { from_b64 } from './b64.ts';
import { scrolled } from '../../src/runtime/scrolled.ts';
import { watch_region } from '../../src/runtime/drift-watch.ts';
import { rootLife } from '@ogygia/machine';
import type { Component } from 'svelte';
import { claims } from './_walk.ts';
import type { RegionMismatchedEvent } from '../../src/contract/runtime-hooks.ts';
import { OgygiaError } from '../../src/messages/core.ts';
import { page_value_reviver } from '../../src/class-downloads.ts';

(globalThis as unknown as { __OGYGIA_DEVTOOLS__: boolean }).__OGYGIA_DEVTOOLS__ = true;
const { link_boot } = await import('../../src/runtime/boot-link.ts');
const { init } = await import('../../src/runtime/lazy-link.ts');
const { load_devalue } = await import('../../src/runtime/devalue-lane.ts');
const { hear, hear_none } = await import('../_hooks.ts');
const { snapshot, clear, configure } = await import('../../src/events/bus.ts');
const { hydrate_island } = await import('../../src/runtime/hydrate-core.ts');
const Counter = (await import('./fixtures/Counter.svelte')).default;
const BlockThenRead = (await import('./fixtures/BlockThenRead.svelte')).default;
const ReadThenBlock = (await import('./fixtures/ReadThenBlock.svelte')).default;
const LakeThenRead = (await import('./fixtures/LakeThenRead.svelte')).default;
const HoverThenRead = (await import('./fixtures/HoverThenRead.svelte')).default;
const KeptThenRead = (await import('./fixtures/KeptThenRead.svelte')).default;
const FileThenRead = (await import('./fixtures/FileThenRead.svelte')).default;
const StateThenRead = (await import('./fixtures/StateThenRead.svelte')).default;
const FieldsThenRead = (await import('./fixtures/FieldsThenRead.svelte')).default;
const RowsThenRead = (await import('./fixtures/RowsThenRead.svelte')).default;
const EachNamesThenRead = (await import('./fixtures/EachNamesThenRead.svelte')).default;
const EachWholesThenRead = (await import('./fixtures/EachWholesThenRead.svelte')).default;
const HtmlThenRead = (await import('./fixtures/HtmlThenRead.svelte')).default;
const { boot_link } = await import('../../src/runtime/lazy-link.ts');
const { L_LAKE_RELEASE } = await import('../../src/runtime/boot-link-index.ts');
const { lake_state } = await import('../../src/runtime/lakes.ts');

type Mod = { default: Component<Record<string, unknown>> };
const counter: Mod = { default: Counter as unknown as Component<Record<string, unknown>> };
let said: string[] = [];
let heard: RegionMismatchedEvent[] = [];
const events = (name: string) =>
	snapshot()
		.filter((e) => e.name === name)
		.map((e) => {
			const { entry, fp, reason } = e as unknown as Record<string, unknown>;
			return { entry, fp, reason };
		});

beforeAll(async () => {
	if (!customElements.get('x-probe2'))
		customElements.define(
			'x-probe2',
			class extends HTMLElement {
				constructor() {
					super();
					this.attachShadow({ mode: 'open' }).append(document.createElement('input'));
				}
			}
		);
	init(link_boot());
	scrolled.watch(document);
	await load_devalue();
});
beforeEach(() => {
	document.body.innerHTML = '';
	said = [];
	heard = [];
	clear();
	configure({ active: true, cap: 4096 });
	hear({ regionMismatched: (e) => void heard.push(e) });
	vi.spyOn(console, 'warn').mockImplementation((...a: unknown[]) => {
		said.push(a.map(String).join(' '));
	});
	vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
	vi.restoreAllMocks();
	hear_none();
});

test('a healed island says why: on its attribute, a devtools event, the hook and the console', () => {
	document.body.innerHTML = from_b64(inject('counter_ssr_b64'));
	const region = document.querySelector('ogygia-region') as HTMLElement;
	region.setAttribute('data-og-fp', 'fp1');
	const entry = region.getAttribute('entry')!;
	const ssr = region.innerHTML;
	region.prepend(document.createElement('style'));
	expect(hydrate_island(region, entry, counter, ssr, true)).not.toBeNull();
	const reason = region.getAttribute('data-og-healed')!;
	expect(reason).toContain('<style>');
	expect(events('region.hydrate.healed')).toEqual([{ entry, fp: 'fp1', reason }]);
	expect(heard).toEqual([{ el: region, kind: 'healed', reason }]);
	expect(said.filter((s) => s.includes('island_healed'))).toHaveLength(1);
});

test('a conflict is said on a devtools event, the hook and the console, naming the element', () => {
	const region = document.createElement('ogygia-region');
	region.innerHTML = '<!--[--><details><summary>s</summary><i>own</i></details><!--]-->';
	document.body.append(region);
	const ssr = '<!--[--><details><summary>s</summary></details><!--]-->';
	const quiet = claims(1);
	expect(hydrate_island(region, '/quiet', quiet, ssr, true)).not.toBeNull();
	expect(events('region.hydrate.conflict')).toEqual([
		{ entry: '/quiet', fp: undefined, reason: '<details>' }
	]);
	expect(heard.filter((e) => e.kind === 'conflict')).toEqual([
		{ el: region, kind: 'conflict', reason: '<details>' }
	]);
	expect(said.filter((s) => s.includes('ownership_conflict'))).toHaveLength(1);
});

/** A component whose walk breaks on its first two runs (the strict attempt, then Svelte's own
 *  recovery's), then renders nothing: the server nodes are thrown away. */
function breaking(): { mod: Mod; runs: string[] } {
	const runs: string[] = [];
	const mod: Mod = {
		default: (() => {
			runs.push('run');
			console.warn(`own warning ${runs.length}`);
			if (runs.length <= 2) throw new TypeError('the walk broke');
		}) as unknown as Component<Record<string, unknown>>
	};
	return { mod, runs };
}

test('an island Svelte re-rendered says so everywhere, with what its strict attempt threw', () => {
	const region = document.createElement('ogygia-region');
	region.setAttribute('data-og-fp', 'fp2');
	region.innerHTML = '<!--[--><p>server</p><!--]-->';
	document.body.append(region);
	const { mod, runs } = breaking();
	expect(hydrate_island(region, '/breaks', mod, null, true)).not.toBeNull();
	expect(runs).toHaveLength(3);
	expect(region.getAttribute('data-og-recovered')).toBe('');
	expect(events('region.hydrate.recovered')).toEqual([
		{ entry: '/breaks', fp: 'fp2', reason: undefined }
	]);
	expect(heard).toEqual([{ el: region, kind: 'recovered' }]);
	const discarded = said.filter((s) => s.includes('hydration_discarded'));
	expect(discarded).toHaveLength(1);
	expect(discarded[0]).toContain(
		'Svelte threw on the strict attempt (after repair): hydration_failed'
	);
});

test('the strict attempt’s own "Failed to hydrate" line is not printed; the island’s own warnings are', () => {
	const region = document.createElement('ogygia-region');
	region.innerHTML = '<!--[--><p>server</p><!--]-->';
	document.body.append(region);
	const warn = console.warn;
	hydrate_island(region, '/breaks', breaking().mod, null, true);
	expect(console.warn, 'console.warn is put back').toBe(warn);
	expect(said.filter((s) => s.startsWith('own warning'))).toEqual([
		'own warning 1',
		'own warning 2',
		'own warning 3'
	]);
	expect(
		said.filter((s) => s.startsWith('Failed to hydrate')),
		'only the recovery’s'
	).toHaveLength(1);
});

test('an island that kept even one of its server elements is no recovery', () => {
	const region = document.createElement('ogygia-region');
	region.innerHTML = '<!--[--><p>kept</p><p>gone</p><!--]-->';
	document.body.append(region);
	const kept = region.querySelector('p')!;
	const mod = claims(1, () => region.querySelectorAll('p')[1].remove());
	hydrate_island(region, '/some', mod, null, true);
	expect(kept.isConnected).toBe(true);
	expect(region.hasAttribute('data-og-recovered')).toBe(false);
});

test('an island with no server elements is no recovery', () => {
	const region = document.createElement('ogygia-region');
	region.innerHTML = '<!--[-->text only<!--]-->';
	document.body.append(region);
	hydrate_island(region, '/text', claims(1), null, true);
	expect(region.hasAttribute('data-og-recovered')).toBe(false);
});

/** The decode's `transportable_class_missing` for a class whose module's import failed (#2403). */
function missing_class(): { error: Error } {
	const error = new OgygiaError('transportable_class_missing', {
		tag: 'src/lib/counter-object.svelte.ts#SharedCounter',
		failure: 'load'
	});
	error.cause = new TypeError(
		'Failed to fetch dynamically imported module: https://app.test/_app/immutable/chunks/a.js'
	);
	return { error };
}

test('an island whose render reads a class that never downloaded fails its hydrate and keeps the server HTML as sent (#2403)', () => {
	const region = document.createElement('ogygia-region');
	const ssr = '<!--[--><p>server</p><!--]-->';
	region.innerHTML = ssr;
	document.body.append(region);
	const server = region.querySelector('p')!;
	const { value, error } = given_up_value();
	const runs: string[] = [];
	const mod: Mod = {
		default: (() => {
			runs.push('run');
			return value.count;
		}) as unknown as Component<Record<string, unknown>>
	};
	expect(() => hydrate_island(region, '/reads-a-missing-class', mod, ssr, true)).toThrow(error);
	expect(runs, 'no re-render: one would read the same missing class').toHaveLength(1);
	expect(region.innerHTML).toBe(ssr);
	expect(server.isConnected, 'a fresh copy, not the node the render walked').toBe(false);
	expect(region.hasAttribute('data-og-recovered')).toBe(false);
	expect(said.filter((s) => s.startsWith('Failed to hydrate'))).toEqual([]);
	expect(said.filter((s) => s.includes('hydration_discarded'))).toEqual([]);
});

/** A page value whose class never downloaded, as the page's reviver hands it out (#2296): any
 *  read throws the decode's `transportable_class_missing`, its cause the module's failed import. */
function given_up_value(): { value: { count: number }; error: Error } {
	const { error } = missing_class();
	const revive = page_value_reviver(() => {
		throw error;
	});
	return { value: revive(undefined as never) as { count: number }, error };
}

const BLOCK_THEN_READ = from_b64(inject('block_then_read_render_b64'));
const UNENVELOPED = BLOCK_THEN_READ.replace(/^<!--\[-->/, '').replace(/<!--\]-->$/, '');

for (const [shape, sent] of [
	['sent in its envelope', BLOCK_THEN_READ],
	['sent with no envelope', UNENVELOPED]
] as const)
	test(`an island whose render reads a class that never downloaded after a finished {#if} block keeps every server node, ${shape} (#2437)`, () => {
		expect(sent).toContain('<ul>');
		const region = document.createElement('ogygia-region');
		region.innerHTML = sent;
		document.body.append(region);
		const list = region.querySelector('ul')!;
		const { value, error } = given_up_value();
		const mod: Mod = {
			default: ((anchor: unknown, props: Record<string, unknown>) =>
				(BlockThenRead as unknown as (a: unknown, p: unknown) => unknown)(anchor, {
					...props,
					read: () => String(value.count)
				})) as unknown as Component<Record<string, unknown>>
		};
		expect(() => hydrate_island(region, '/block-then-read', mod, sent, true)).toThrow(error);
		expect(region.innerHTML).toBe(sent);
		expect(
			list.isConnected,
			'the walk’s node is gone, a fresh one from the server copy is in'
		).toBe(false);
		expect(said.filter((s) => s.startsWith('Failed to hydrate'))).toEqual([]);
	});

test('an island that met a mismatch before it read a class that never downloaded still ends with the server HTML as sent (#2437)', () => {
	const drifted = BLOCK_THEN_READ.replace('<ul>', '<!----><ul>');
	expect(drifted).not.toBe(BLOCK_THEN_READ);
	const region = document.createElement('ogygia-region');
	region.innerHTML = drifted;
	document.body.append(region);
	const { value, error } = given_up_value();
	const runs: string[] = [];
	const mod: Mod = {
		default: ((anchor: unknown, props: Record<string, unknown>) => {
			runs.push('run');
			return (BlockThenRead as unknown as (a: unknown, p: unknown) => unknown)(anchor, {
				...props,
				read: () => String(value.count)
			});
		}) as unknown as Component<Record<string, unknown>>
	};
	expect(() => hydrate_island(region, '/drift-then-read', mod, drifted, false)).toThrow(error);
	expect(runs.length, 'the strict run met the mismatch first, so the recovery ran').toBeGreaterThan(
		1
	);
	expect(region.innerHTML).toBe(drifted);
});

/** `component` called with `extra` props on top of the hydrate's. */
const with_props = (component: unknown, extra: Record<string, unknown>): Mod => ({
	default: ((anchor: unknown, props: Record<string, unknown>) =>
		(component as (a: unknown, p: unknown) => unknown)(anchor, {
			...props,
			...extra
		})) as unknown as Component<Record<string, unknown>>
});

const RECORD = Symbol.for('ogygia.class-download-record');

test('a class-download record an older ogygia copy on the page made first leaves every island to hydrate (#2437)', () => {
	const g = globalThis as Record<symbol, unknown>;
	const ours = g[RECORD];
	g[RECORD] = { failures: new Map(), given_up: new Map() };
	try {
		document.body.innerHTML = from_b64(inject('counter_ssr_b64'));
		const region = document.querySelector('ogygia-region') as HTMLElement;
		const app = hydrate_island(region, region.getAttribute('entry')!, counter, null, true);
		expect(app).not.toBeNull();
		app!.dispose();
		const { value, error } = given_up_value();
		expect(() => value.count, 'a failed read throws the decode’s error').toThrow(error);
	} finally {
		g[RECORD] = ours;
	}
});

/** The island's own server HTML, out of the page `LakeThenReadPage` rendered. */
const LAKE_THEN_READ = (() => {
	const box = document.createElement('div');
	box.innerHTML = from_b64(inject('lake_then_read_render_b64'));
	return box.querySelector('ogygia-region')!.innerHTML;
})();

test('an island whose render reads a class that never downloaded after a lake in a finished {#if} block keeps that lake, settled (#2437)', () => {
	expect(LAKE_THEN_READ).toContain('wake="none"');
	const region = document.createElement('ogygia-region');
	region.innerHTML = LAKE_THEN_READ;
	document.body.append(region);
	const lake = region.querySelector('ogygia-region[wake="none"]')!;
	const frozen = lake.querySelector('b')!;
	const { value, error } = given_up_value();
	const mod = with_props(LakeThenRead, { read: () => String(value.count) });
	expect(() => hydrate_island(region, '/lake-then-read', mod, LAKE_THEN_READ, true)).toThrow(error);
	expect(region.innerHTML).toBe(LAKE_THEN_READ);
	expect(region.querySelector('ogygia-region[wake="none"]'), 'the held lake, moved over').toBe(
		lake
	);
	expect(frozen.isConnected).toBe(true);
	expect(lake_state.lake_settled(lake), 'the regions in it run').toBe(true);
});

test('an island that hydrated keeps its live nodes when a throw comes after its hydrate (#2437)', () => {
	const region = document.createElement('ogygia-region');
	region.innerHTML = LAKE_THEN_READ.replace(/^<!--\[-->/, '').replace(/<!--\]-->$/, '');
	document.body.append(region);
	const lake = region.querySelector('ogygia-region[wake="none"]')!;
	const inner = document.createElement('ogygia-region');
	const thrown = new Error('a region in the lake threw as it connected');
	(inner as unknown as { connectedCallback(): void }).connectedCallback = () => {
		throw thrown;
	};
	lake.append(inner);
	const text = region.querySelector('p')!.firstChild!;
	const mod = with_props(LakeThenRead, { read: () => '3' });
	expect(() => hydrate_island(region, '/lake-then-throw', mod, region.innerHTML, true)).toThrow(
		thrown
	);
	expect(text.isConnected, 'the app’s own text node is still the page’s').toBe(true);
});

test('an island whose render caught a failed read and then threw its own error fails with its own error, not as a class download, and keeps the server HTML (#2437 review 3)', () => {
	const region = document.createElement('ogygia-region');
	const ssr = '<!--[--><p>server</p><!--]-->';
	region.innerHTML = ssr;
	document.body.append(region);
	const { value, error } = given_up_value();
	const own = new Error('the island’s own bug');
	const caught: unknown[] = [];
	const mod: Mod = {
		default: (() => {
			try {
				const _count = value.count;
			} catch (e) {
				caught.push(e);
			}
			throw own;
		}) as unknown as Component<Record<string, unknown>>
	};
	expect(() => hydrate_island(region, '/own-bug-after-read', mod, ssr, true)).toThrow(own.message);
	expect(caught[0]).toBe(error);
	expect(region.innerHTML).toBe(ssr);
});

const HOVER_THEN_READ = from_b64(inject('hover_then_read_render_b64'));

test('an island whose hydrate failed keeps no listener its walk added on the server nodes (#2437)', () => {
	const region = document.createElement('ogygia-region');
	region.innerHTML = HOVER_THEN_READ;
	document.body.append(region);
	const { value, error } = given_up_value();
	const hovered = vi.fn();
	const mod = with_props(HoverThenRead, { read: () => String(value.count), hovered });
	expect(() => hydrate_island(region, '/hover-then-read', mod, HOVER_THEN_READ, true)).toThrow(
		error
	);
	expect(region.innerHTML).toBe(HOVER_THEN_READ);
	region.querySelector('[data-hover]')!.dispatchEvent(new MouseEvent('mouseenter'));
	expect(hovered).not.toHaveBeenCalled();
});

test('an island that catches a failed read and shows a fallback, then meets a mismatch (its {#if} block’s marker missing), still recovers and mounts (#2437 review 3)', () => {
	const sent = from_b64(inject('read_then_block_render_b64'));
	const drifted = sent.replace('<!--[0-->', '');
	expect(drifted).not.toBe(sent);
	const region = document.createElement('ogygia-region');
	region.innerHTML = drifted;
	document.body.append(region);
	const { value } = given_up_value();
	const runs: string[] = [];
	const read = () => {
		runs.push('read');
		try {
			return String(value.count);
		} catch {
			return '3';
		}
	};
	const app = hydrate_island(
		region,
		'/caught-read-then-drift',
		with_props(ReadThenBlock, { read }),
		drifted,
		false
	);
	expect(app, 'the recovery mounted it').not.toBeNull();
	expect(runs.length, 'the strict run read it, then the recovery').toBeGreaterThan(1);
	expect(region.querySelector('p')!.textContent).toBe('3');
	app!.dispose();
});

const KEPT_THEN_READ = from_b64(inject('kept_then_read_render_b64'));

test('an island whose hydrate failed keeps every part its walk never owned: a kept widget, an answered hole and a typed field (#2437 review 3)', () => {
	expect(KEPT_THEN_READ).toContain('data-ogygia-keep');
	const region = document.createElement('ogygia-region');
	region.innerHTML = KEPT_THEN_READ;
	document.body.append(region);
	const keep = region.querySelector('[data-ogygia-keep]')!;
	keep.append(Object.assign(document.createElement('b'), { textContent: 'widget' }));
	const hole = region.querySelector('ogygia-region')!;
	hole.replaceChildren(Object.assign(document.createElement('em'), { textContent: 'answer' }));
	region.querySelector('input')!.value = 'typed';
	const { value, error } = given_up_value();
	const mod = with_props(KeptThenRead, { read: () => String(value.count) });
	expect(() => hydrate_island(region, '/kept-then-read', mod, KEPT_THEN_READ, true)).toThrow(error);
	expect(region.querySelector('[data-ogygia-keep]'), 'the widget’s own node').toBe(keep);
	expect(keep.querySelector('b')?.textContent).toBe('widget');
	expect(region.querySelector('ogygia-region'), 'the hole that has its answer').toBe(hole);
	expect(hole.querySelector('em')?.textContent).toBe('answer');
	expect(region.querySelector('input')!.value, 'what the visitor typed').toBe('typed');
	expect(region.querySelector('p')!.textContent).toBe('3');
});

test('an island whose hydrate failed after it changed a typed field’s type puts back what the visitor typed, as the server’s field holds it (#2633)', () => {
	const region = document.createElement('ogygia-region');
	region.innerHTML = KEPT_THEN_READ;
	document.body.append(region);
	region.querySelector('input')!.value = 'typed';
	const { value, error } = given_up_value();
	const mod = with_props(KeptThenRead, {
		read: () => {
			region.querySelector('input')!.setAttribute('type', 'checkbox');
			return String(value.count);
		}
	});
	expect(() => hydrate_island(region, '/kept-then-read', mod, KEPT_THEN_READ, true)).toThrow(error);
	const field = region.querySelector('input')!;
	expect([field.type, field.value], 'the server’s field, with what the visitor typed').toEqual([
		'text',
		'typed'
	]);
});

const FILE_THEN_READ = from_b64(inject('file_then_read_render_b64'));

test('an island whose hydrate failed with a file the visitor picked is put back, keeps that file and its tick, and fails with its own error (#2437 review 5)', () => {
	const region = document.createElement('ogygia-region');
	region.innerHTML = FILE_THEN_READ;
	document.body.append(region);
	const picked = new DataTransfer();
	picked.items.add(new File(['hi'], 'note.txt', { type: 'text/plain' }));
	const [file, box] = region.querySelectorAll('input');
	file.files = picked.files;
	box.checked = true;
	const { value, error } = given_up_value();
	const mod = with_props(FileThenRead, { read: () => String(value.count) });
	expect(() => hydrate_island(region, '/file-then-read', mod, FILE_THEN_READ, true)).toThrow(error);
	const [file_after, box_after] = region.querySelectorAll('input');
	expect(file_after, 'a fresh copy, not the field the render walked').not.toBe(file);
	expect(file_after.files?.[0]?.name, 'the file the visitor picked').toBe('note.txt');
	expect(box_after.checked, 'the visitor’s tick').toBe(true);
	expect(region.querySelector('p')!.textContent).toBe('3');
});

test('an island whose hydrate failed after it made a picked file field a text field names that field lost, and fails with its own error (#2633)', () => {
	const region = document.createElement('ogygia-region');
	region.innerHTML = FILE_THEN_READ;
	document.body.append(region);
	const picked = new DataTransfer();
	picked.items.add(new File(['hi'], 'note.txt', { type: 'text/plain' }));
	region.querySelector('input')!.files = picked.files;
	const { value, error } = given_up_value();
	const mod = with_props(FileThenRead, {
		read: () => {
			region.querySelector('input')!.setAttribute('type', 'text');
			return String(value.count);
		}
	});
	expect(() => hydrate_island(region, '/file-then-read', mod, FILE_THEN_READ, true)).toThrow(error);
	expect(region.querySelector('input')!.type, 'the server’s field').toBe('file');
	expect(put_back_said().join('')).toContain('input[name="f"]');
	region.remove();
});

const STATE_THEN_READ = from_b64(inject('state_then_read_render_b64'));

/** A region of StateThenRead whose hydrate reads a class that never downloaded. */
function state_then_read(
	sent = STATE_THEN_READ,
	touched = true
): { region: HTMLElement; fail: () => void } {
	const region = document.createElement('ogygia-region');
	region.innerHTML = sent;
	document.body.append(region);
	const sleep = rootLife();
	watch_region(sleep, region);
	const { value, error } = given_up_value();
	const mod = with_props(StateThenRead, { read: () => String(value.count) });
	const fail = () => {
		expect(() => hydrate_island(region, '/state-then-read', mod, sent, touched)).toThrow(error);
		sleep.close();
	};
	return { region, fail };
}

/** Scrolls `el` and waits for its scroll event, as a visitor's scroll lands before a later hydrate. */
function scroll(el: HTMLElement, top: number, left: number): Promise<unknown> {
	const landed = new Promise((done) => el.addEventListener('scroll', done, { once: true }));
	el.scrollTop = top;
	el.scrollLeft = left;
	return landed;
}

const FIELDS_THEN_READ = from_b64(inject('fields_then_read_render_b64'));

/** A region of FieldsThenRead, untouched, whose hydrate reads a class that never downloaded. */
function fields_then_read(): { region: HTMLElement; fail: () => void } {
	const region = document.createElement('ogygia-region');
	region.innerHTML = FIELDS_THEN_READ;
	document.body.append(region);
	const sleep = rootLife();
	watch_region(sleep, region);
	const { value, error } = given_up_value();
	const mod = with_props(FieldsThenRead, { read: () => String(value.count) });
	const fail = () => {
		expect(() => hydrate_island(region, '/fields-then-read', mod, FIELDS_THEN_READ, false)).toThrow(
			error
		);
		sleep.close();
	};
	return { region, fail };
}

const ROWS_THEN_READ = from_b64(inject('rows_then_read_render_b64'));

/** A region of RowsThenRead, watched while it sleeps as the runtime watches it, whose hydrate reads
 *  a class that never downloaded. */
function rows_then_read(): { region: HTMLElement; fail: () => void } {
	const region = document.createElement('ogygia-region');
	region.innerHTML = ROWS_THEN_READ;
	document.body.append(region);
	const sleep = rootLife();
	watch_region(sleep, region);
	const { value, error } = given_up_value();
	const mod = with_props(RowsThenRead, { read: () => String(value.count) });
	const fail = () => {
		expect(() => hydrate_island(region, '/rows-then-read', mod, ROWS_THEN_READ, false)).toThrow(
			error
		);
		sleep.close();
	};
	return { region, fail };
}

const row = (name: string) => {
	const li = document.createElement('li');
	li.append(name, ' ', Object.assign(document.createElement('input'), { name: 'qty' }));
	return li;
};

const put_back_said = () => said.filter((s) => s.includes('island_not_put_back'));
const input = (region: Element, sel: string) => region.querySelector<HTMLInputElement>(sel)!;

/** StateThenRead sent with a stray marker before its read, so the strict walk meets a mismatch and
 *  Svelte's recovery empties the region and renders it again before the read fails. */
const STATE_DRIFTED = STATE_THEN_READ.replace('<p>', '<!----><p>');

test('an island whose recovery failed while the visitor typed in it keeps the focus and the caret (#2437 review 7)', () => {
	expect(STATE_DRIFTED).not.toBe(STATE_THEN_READ);
	const { region, fail } = state_then_read(STATE_DRIFTED, false);
	const field = region.querySelector('input')!;
	field.focus();
	field.value = 'typed';
	field.setSelectionRange(1, 2);
	fail();
	const after = region.querySelector('input')!;
	expect(document.activeElement, 'the field still has the focus').toBe(after);
	expect([after.value, after.selectionStart, after.selectionEnd]).toEqual(['typed', 1, 2]);
	region.remove();
});

test('an island whose recovery failed keeps a focused textarea and its selection (#2437 review 7)', () => {
	const { region, fail } = state_then_read(STATE_DRIFTED, false);
	const text = region.querySelector('textarea')!;
	text.focus();
	text.setSelectionRange(3, 7, 'forward');
	fail();
	const after = region.querySelector('textarea')!;
	expect(document.activeElement).toBe(after);
	expect([after.selectionStart, after.selectionEnd, after.selectionDirection]).toEqual([
		3,
		7,
		'forward'
	]);
	region.remove();
});

test('an island whose strict hydrate failed after tearing down a block keeps the focus on that block’s element (#2437 review 7)', () => {
	const region = document.createElement('ogygia-region');
	region.innerHTML = BLOCK_THEN_READ;
	document.body.append(region);
	const sleep = rootLife();
	watch_region(sleep, region);
	region.querySelector('li')!.focus();
	expect(document.activeElement?.localName).toBe('li');
	const { value, error } = given_up_value();
	const mod = with_props(BlockThenRead, { read: () => String(value.count) });
	expect(() => hydrate_island(region, '/block-then-read', mod, BLOCK_THEN_READ, true)).toThrow(
		error
	);
	expect(document.activeElement, 'the first item of the put-back list').toBe(
		region.querySelector('li')
	);
	sleep.close();
	region.remove();
});

test('an island whose put-back throws after the server HTML is back keeps its kept widget and its hole, and fails with its own error (#2437 review 7)', () => {
	const region = document.createElement('ogygia-region');
	region.innerHTML = KEPT_THEN_READ;
	document.body.append(region);
	const keep = region.querySelector('[data-ogygia-keep]')!;
	const hole = region.querySelector('ogygia-region')!;
	region.querySelector('input')!.focus();
	const broke = new Error('focus broke');
	vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(() => {
		throw broke;
	});
	const { value, error } = given_up_value();
	const mod = with_props(KeptThenRead, { read: () => String(value.count) });
	expect(() => hydrate_island(region, '/kept-then-read', mod, KEPT_THEN_READ, true)).toThrow(error);
	expect(region.querySelector('[data-ogygia-keep]')).toBe(keep);
	expect(region.querySelector('ogygia-region')).toBe(hole);
	expect(said.find((s) => s.includes('island_not_put_back'))).toContain('focus broke');
	region.remove();
});

test('an island whose put-back throws after the server HTML is back keeps its lake, settled (#2437 review 7)', () => {
	const region = document.createElement('ogygia-region');
	region.innerHTML = LAKE_THEN_READ;
	document.body.append(region);
	const lake = region.querySelector('ogygia-region[wake="none"]')!;
	region.querySelector('h2')!.focus();
	vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(() => {
		throw new Error('focus broke');
	});
	const { value, error } = given_up_value();
	const mod = with_props(LakeThenRead, { read: () => String(value.count) });
	expect(() => hydrate_island(region, '/lake-then-read', mod, LAKE_THEN_READ, true)).toThrow(error);
	expect(region.querySelector('ogygia-region[wake="none"]')).toBe(lake);
	expect(lake_state.lake_settled(lake), 'the regions in it run').toBe(true);
	region.remove();
});

test('an island whose hydrate failed while the visitor typed in it keeps the focus and the caret where they were (#2437 review 6)', () => {
	const { region, fail } = state_then_read();
	const field = region.querySelector('input')!;
	field.focus();
	field.value = 'typed';
	field.setSelectionRange(2, 3, 'backward');
	fail();
	const after = region.querySelector('input')!;
	expect(after, 'a fresh copy, not the field the render walked').not.toBe(field);
	expect(document.activeElement, 'the field still has the focus').toBe(after);
	expect([after.selectionStart, after.selectionEnd, after.selectionDirection]).toEqual([
		2,
		3,
		'backward'
	]);
	region.remove();
});

test('an island whose hydrate failed keeps what the visitor opened, scrolled and left half-ticked (#2437 review 6)', async () => {
	const { region, fail } = state_then_read();
	region.querySelector('details')!.open = true;
	region.querySelector<HTMLInputElement>('input[type=checkbox]')!.indeterminate = true;
	const pane = region.querySelector<HTMLElement>('.pane')!;
	await scroll(pane, 50, 30);
	const scrolled = [pane.scrollTop, pane.scrollLeft];
	expect(scrolled[1], 'the pane scrolls sideways').toBeGreaterThan(0);
	fail();
	expect(region.querySelector('details')!.open, 'the details the visitor opened').toBe(true);
	expect(region.querySelector<HTMLInputElement>('input[type=checkbox]')!.indeterminate).toBe(true);
	const pane_after = region.querySelector<HTMLElement>('.pane')!;
	expect(pane_after).not.toBe(pane);
	expect([pane_after.scrollTop, pane_after.scrollLeft]).toEqual(scrolled);
	region.remove();
});

test('an island whose hydrate failed with its dialog open as a modal keeps it open as a modal (#2437 review 6)', () => {
	const { region, fail } = state_then_read();
	region.querySelector('dialog')!.showModal();
	fail();
	const dialog = region.querySelector('dialog')!;
	expect(dialog.open).toBe(true);
	expect(dialog.matches(':modal'), 'still a modal, not only open').toBe(true);
	dialog.close();
	region.remove();
});

test('an island whose recovery failed keeps what the visitor scrolled (#2437 review 9)', async () => {
	const { region, fail } = state_then_read(STATE_DRIFTED, false);
	const pane = region.querySelector<HTMLElement>('.pane')!;
	await scroll(pane, 50, 30);
	const scrolled = [pane.scrollTop, pane.scrollLeft];
	expect(scrolled[0]).toBeGreaterThan(0);
	fail();
	const pane_after = region.querySelector<HTMLElement>('.pane')!;
	expect([pane_after.scrollTop, pane_after.scrollLeft]).toEqual(scrolled);
	region.remove();
});

test('an island whose recovery failed with its dialog open as a modal keeps it open as a modal (#2437 review 9)', () => {
	const { region, fail } = state_then_read(STATE_DRIFTED, false);
	region.querySelector('dialog')!.showModal();
	fail();
	const dialog = region.querySelector('dialog')!;
	expect(dialog.open).toBe(true);
	expect(dialog.matches(':modal'), 'still a modal, not only open').toBe(true);
	dialog.close();
	region.remove();
});

test('an island whose hydrate failed with an element a script added after its last one says it was not put back (#2437 review 9)', () => {
	const region = document.createElement('ogygia-region');
	region.innerHTML = KEPT_THEN_READ;
	document.body.append(region);
	const added = document.createElement('div');
	added.setAttribute('data-ogygia-keep', '');
	region.append(added);
	const { value, error } = given_up_value();
	const mod = with_props(KeptThenRead, { read: () => String(value.count) });
	expect(() => hydrate_island(region, '/kept-then-read', mod, KEPT_THEN_READ, false)).toThrow(
		error
	);
	expect(said.filter((s) => s.includes('island_not_put_back'))).toHaveLength(1);
	region.remove();
});

test('an island whose hydrate failed with a field a script added before a typed one gives the typed value back to its own field, and says the put-back stopped pairing (#2437 review 9)', () => {
	const { region, fail } = state_then_read(STATE_THEN_READ, false);
	const q = region.querySelector<HTMLInputElement>('input[name=q]')!;
	q.value = 'typed';
	const added = Object.assign(document.createElement('input'), { name: 'extra', value: 'added' });
	q.before(added);
	fail();
	expect(region.querySelector<HTMLInputElement>('input[name=q]')!.value).toBe('typed');
	expect(region.querySelector<HTMLTextAreaElement>('textarea')!.value).toBe('server text');
	expect(said.filter((s) => s.includes('island_not_put_back'))).toHaveLength(1);
	region.remove();
});

test('an island whose hydrate failed with the focus inside an element’s shadow root keeps the focus on that field, in the root the copy carries (#2437 review 9, #2591)', () => {
	const { region, fail } = state_then_read();
	const host = region.querySelector<HTMLElement>('.host')!;
	const field = document.createElement('input');
	host.attachShadow({ mode: 'open' }).append(field);
	field.focus();
	expect(document.activeElement).toBe(host);
	fail();
	const now = region.querySelector('.host')!;
	expect(now.shadowRoot?.activeElement, 'the same field, focused').toBe(field);
	region.remove();
});

test('an island whose hydrate failed after a script took out a radio keeps the visitor’s pick on its own radio (#2437 review 10)', () => {
	const { region, fail } = fields_then_read();
	input(region, 'input[value=s]').remove();
	input(region, 'input[value=m]').checked = true;
	fail();
	expect(input(region, 'input[value=m]').checked).toBe(true);
	expect(input(region, 'input[value=s]').checked).toBe(false);
	region.remove();
});

test('an island whose hydrate failed after a script took out an option keeps the visitor’s pick on its own option (#2437 review 10)', () => {
	const { region, fail } = fields_then_read();
	region.querySelector('option[value=x]')!.remove();
	region.querySelector('select')!.value = 'z';
	fail();
	expect(region.querySelector('select')!.value).toBe('z');
	region.remove();
});

test('an island whose hydrate failed after a script took out a field keeps what the visitor typed in the next one, there (#2437 review 10)', () => {
	const { region, fail } = fields_then_read();
	input(region, '.a').remove();
	input(region, '.b').value = 'B';
	fail();
	expect(input(region, '.b').value).toBe('B');
	expect(input(region, '.a').value).toBe('a');
	region.remove();
});

test('an island whose hydrate failed after a script took out one of two look-alike fields carries the typed value into neither, and names the field it lost (#2437 review 10)', () => {
	const { region, fail } = fields_then_read();
	input(region, '.c').remove();
	input(region, '.d').value = 'D';
	fail();
	expect(input(region, '.c').value).toBe('');
	expect(input(region, '.d').value).toBe('');
	expect(put_back_said()).toHaveLength(1);
	expect(put_back_said()[0]).toContain('input');
	region.remove();
});

test('an island whose hydrate failed after a script swapped two fields never crosses their typed values, and names the one it moved if its value is lost (#2437 review 10, review 12)', () => {
	const { region, fail } = fields_then_read();
	const a = input(region, '.a');
	const b = input(region, '.b');
	a.value = 'A1';
	b.value = 'B1';
	b.after(a);
	fail();
	expect(input(region, '.b').value).toBe('B1');
	expect(input(region, '.a').value).not.toBe('B1');
	if (input(region, '.a').value !== 'A1') expect(put_back_said().join('')).toContain('input');
	region.remove();
});

test('an island whose hydrate failed keeps a password the visitor revealed as text (#2437 review 10)', () => {
	const { region, fail } = fields_then_read();
	const pw = input(region, 'input[name=pw]');
	pw.value = 'secret';
	pw.type = 'text';
	fail();
	expect(input(region, 'input[name=pw]').value).toBe('secret');
	expect(put_back_said()).toEqual([]);
	region.remove();
});

test('an island whose hydrate failed keeps what the visitor typed in an editable element (#2437 review 10)', () => {
	const { region, fail } = fields_then_read();
	region.querySelector('.note')!.textContent = 'typed by user';
	fail();
	expect(region.querySelector('.note')!.textContent).toBe('typed by user');
	expect(put_back_said()).toEqual([]);
	region.remove();
});

test('an island whose hydrate failed with an icon a password manager put beside a field keeps the typed value and says nothing (#2437 review 10)', () => {
	const { region, fail } = state_then_read(STATE_THEN_READ, false);
	const q = input(region, 'input[name=q]');
	q.value = 'typed';
	q.after(document.createElement('span'));
	fail();
	expect(input(region, 'input[name=q]').value).toBe('typed');
	expect(put_back_said()).toEqual([]);
	region.remove();
});

test('a hydrate that keeps a server copy reads no element’s scroll that no scroll moved (#2437 review 10)', () => {
	const { region, fail } = state_then_read();
	const read = vi.spyOn(Element.prototype, 'scrollTop', 'get');
	fail();
	expect(read).not.toHaveBeenCalled();
	region.remove();
});

test('an island whose hydrate failed after a script took out a row and added one never gives a look-alike row the typed value, and names what it lost (#2437 review 11)', () => {
	const { region, fail } = rows_then_read();
	region.querySelector('.alice')!.remove();
	region.querySelector('ul')!.append(row('Dave'));
	input(region, '.bob input').value = 'bob5';
	fail();
	expect(input(region, '.alice input').value).toBe('');
	expect(input(region, '.carol input').value).toBe('');
	if (input(region, '.bob input').value !== 'bob5')
		expect(put_back_said().join('')).toContain('qty');
	region.remove();
});

test('an island whose hydrate failed after a script sorted its rows never gives another row the typed value (#2437 review 11)', () => {
	const { region, fail } = rows_then_read();
	input(region, '.alice input').value = 'alice1';
	region.querySelector('ul')!.append(region.querySelector('.alice')!);
	fail();
	expect(input(region, '.bob input').value).toBe('');
	expect(input(region, '.carol input').value).toBe('');
	if (input(region, '.alice input').value !== 'alice1')
		expect(put_back_said().join('')).toContain('qty');
	region.remove();
});

test('an island whose hydrate failed after a script took out a checkbox and added a look-alike never ticks the wrong one (#2437 review 11)', () => {
	const { region, fail } = rows_then_read();
	input(region, '.ca').remove();
	const added = Object.assign(document.createElement('input'), { type: 'checkbox', name: 'c' });
	region.querySelector('.f2')!.after(added);
	input(region, '.cb').checked = true;
	fail();
	expect(input(region, '.ca').checked).toBe(false);
	if (!input(region, '.cb').checked) expect(put_back_said().join('')).toContain('c');
	region.remove();
});

test('an island whose hydrate failed after a script swapped two look-alike textareas never crosses what was typed in them (#2437 review 11)', () => {
	const { region, fail } = rows_then_read();
	const t1 = region.querySelector<HTMLTextAreaElement>('.t1')!;
	const t2 = region.querySelector<HTMLTextAreaElement>('.t2')!;
	t1.value = 'typed one';
	t2.value = 'typed two';
	t1.before(t2);
	fail();
	expect(region.querySelector<HTMLTextAreaElement>('.t1')!.value).not.toBe('typed two');
	expect(region.querySelector<HTMLTextAreaElement>('.t2')!.value).not.toBe('typed one');
	region.remove();
});

test('an island whose hydrate failed after a script swapped value-less options never selects the wrong one (#2437 review 11)', () => {
	const { region, fail } = rows_then_read();
	region.querySelector('.oa')!.remove();
	region
		.querySelector('select')!
		.append(Object.assign(document.createElement('option'), { text: 'z' }));
	region.querySelector<HTMLOptionElement>('.ob')!.selected = true;
	fail();
	expect(region.querySelector<HTMLOptionElement>('.oa')!.selected).toBe(false);
	region.remove();
});

test('an island whose hydrate failed after a script swapped two file fields never gives the picked file to the other (#2437 review 11)', () => {
	const { region, fail } = rows_then_read();
	const picked = new DataTransfer();
	picked.items.add(new File(['hi'], 'note.txt', { type: 'text/plain' }));
	const f1 = input(region, '.f1');
	f1.files = picked.files;
	f1.before(input(region, '.f2'));
	fail();
	expect(input(region, '.f2').files?.length ?? 0).toBe(0);
	region.remove();
});

test('a scroll in the same task as a failed hydrate, before its scroll event, is not put back (#2437 review 11)', () => {
	const { region, fail } = state_then_read();
	const pane = region.querySelector<HTMLElement>('.pane')!;
	pane.scrollTop = 50;
	expect(pane.scrollTop).toBeGreaterThan(0);
	fail();
	expect(region.querySelector<HTMLElement>('.pane')!.scrollTop).toBe(0);
	region.remove();
});

test('an island whose hydrate failed after a script swapped two radios’ values in place never ticks the other radio (#2437 review 12)', () => {
	const { region, fail } = fields_then_read();
	const s = input(region, 'input[value=s]');
	const m = input(region, 'input[value=m]');
	s.checked = true;
	s.value = 'm';
	m.value = 's';
	fail();
	expect(input(region, 'input[value=m]').checked).toBe(false);
	if (!input(region, 'input[value=s]').checked) expect(put_back_said().join('')).toContain('s');
	region.remove();
});

test('an island whose hydrate failed after a script moved a field’s name and type onto another in place never gives the typed password to the other field (#2437 review 12)', () => {
	const { region, fail } = fields_then_read();
	const pw = input(region, 'input[name=pw]');
	pw.value = 'hunter2';
	pw.removeAttribute('name');
	pw.removeAttribute('type');
	input(region, '.c').setAttribute('name', 'pw');
	fail();
	expect(input(region, '.c').value).not.toBe('hunter2');
	expect(input(region, '.d').value).not.toBe('hunter2');
	if (input(region, 'input[name=pw]').value !== 'hunter2')
		expect(put_back_said().join('')).toContain('input');
	region.remove();
});

test('an island whose hydrate failed with a typed field inside a shadow root a script attached keeps that root and the typed value, and names nothing lost (#2437 review 12, #2591)', () => {
	const { region, fail } = state_then_read();
	const field = document.createElement('input');
	region.querySelector('.host')!.attachShadow({ mode: 'open' }).append(field);
	field.value = 'shadow typed';
	fail();
	expect(region.querySelector('.host')!.shadowRoot?.querySelector('input')?.value).toBe(
		'shadow typed'
	);
	expect(put_back_said()).toEqual([]);
	region.remove();
});

test('an island whose hydrate failed with a typed field inside a web component’s shadow root names that component as lost (#2437 review 12)', () => {
	const { region, fail } = fields_then_read();
	const field = region.querySelector('x-probe2')!.shadowRoot!.querySelector('input')!;
	field.value = 'typed';
	fail();
	expect(put_back_said().join('')).toContain('x-probe2');
	region.remove();
});

test('an island whose hydrate failed after a script swapped value-less options’ labels selects the option whose value the visitor picked (#2437 review 13)', () => {
	const { region, fail } = rows_then_read();
	const a = region.querySelector<HTMLOptionElement>('.oa')!;
	const b = region.querySelector<HTMLOptionElement>('.ob')!;
	a.text = 'b';
	b.text = 'a';
	a.selected = true;
	fail();
	const picked = Array.from(region.querySelector('select')!.selectedOptions, (o) => o.value);
	expect(picked).toEqual(['b']);
	region.remove();
});

test('an island whose hydrate failed after a script copied a typed value into its value attribute names the field when it loses that value (#2437 review 13)', () => {
	const { region, fail } = fields_then_read();
	const c = input(region, '.c');
	c.value = 'C';
	c.setAttribute('value', c.value);
	fail();
	if (input(region, '.c').value !== 'C') expect(put_back_said().join('')).toContain('input');
	region.remove();
});

test('an island whose hydrate failed after a script made a ticked checkbox its own default names it when the tick is lost (#2437 review 13)', () => {
	const { region, fail } = rows_then_read();
	input(region, '.ca').remove();
	const cb = input(region, '.cb');
	cb.checked = true;
	cb.setAttribute('checked', '');
	fail();
	if (!input(region, '.cb').checked) expect(put_back_said().join('')).toContain('c');
	region.remove();
});

test('an island whose hydrate failed after a script made typed text a textarea’s own default names it when the text is lost (#2437 review 13)', () => {
	const { region, fail } = rows_then_read();
	region.querySelector('.t1')!.remove();
	const t2 = region.querySelector<HTMLTextAreaElement>('.t2')!;
	t2.value = 'typed';
	t2.textContent = t2.value;
	fail();
	if (region.querySelector<HTMLTextAreaElement>('.t2')!.value !== 'typed')
		expect(put_back_said().join('')).toContain('textarea');
	region.remove();
});

test('an island whose hydrate failed after a script gave a wrapper an id keeps the typed values inside it and says nothing (#2437 review 13)', () => {
	const { region, fail } = rows_then_read();
	region.querySelector('ul')!.id = 'tip-1';
	input(region, '.bob input').value = 'bob5';
	fail();
	expect(input(region, '.bob input').value).toBe('bob5');
	expect(put_back_said()).toEqual([]);
	region.remove();
});

const EACH_NAMES_THEN_READ = from_b64(inject('each_names_then_read_render_b64'));

test('an island whose failed hydrate renamed its fields in the client’s order gives the typed value back to the field it was typed in (#2437 review 14)', () => {
	const region = document.createElement('ogygia-region');
	region.innerHTML = EACH_NAMES_THEN_READ;
	document.body.append(region);
	const sleep = rootLife();
	watch_region(sleep, region);
	input(region, 'input[name=a]').value = 'A';
	const { value, error } = given_up_value();
	const mod = with_props(EachNamesThenRead, { nm: ['b', 'a'], read: () => String(value.count) });
	expect(() =>
		hydrate_island(region, '/each-names-then-read', mod, EACH_NAMES_THEN_READ, false)
	).toThrow(error);
	sleep.close();
	expect(input(region, 'input[name=b]').value).toBe('');
	expect(input(region, 'input[name=a]').value).toBe('A');
	expect(put_back_said()).toEqual([]);
	region.remove();
});

const EACH_WHOLES_THEN_READ = from_b64(inject('each_wholes_then_read_render_b64'));

test('an island whose failed hydrate gave its details and editable blocks ids in the client’s order keeps each open state and text where the visitor left it, under its server id (#2437 review 10)', () => {
	const region = document.createElement('ogygia-region');
	region.innerHTML = EACH_WHOLES_THEN_READ;
	document.body.append(region);
	const sleep = rootLife();
	watch_region(sleep, region);
	region.querySelector<HTMLDetailsElement>('#da')!.open = true;
	region.querySelector('#ca')!.textContent = 'CA';
	const { value, error } = given_up_value();
	const mod = with_props(EachWholesThenRead, { nm: ['b', 'a'], read: () => String(value.count) });
	expect(() =>
		hydrate_island(region, '/each-wholes-then-read', mod, EACH_WHOLES_THEN_READ, false)
	).toThrow(error);
	sleep.close();
	expect(region.querySelector<HTMLDetailsElement>('#da')!.open).toBe(true);
	expect(region.querySelector<HTMLDetailsElement>('#db')!.open).toBe(false);
	expect(region.querySelector('#ca')!.textContent).toBe('CA');
	expect(region.querySelector('#cb')!.textContent).toBe('');
	expect(put_back_said()).toEqual([]);
	region.remove();
});

test('an island whose put-back throws still fails with its own hydrate error, and says the put-back failed (#2437 review 6)', () => {
	const { region, fail } = state_then_read();
	const broke = new Error('put back broke');
	region.replaceChildren = () => {
		throw broke;
	};
	fail();
	expect(said.filter((s) => s.includes('island_not_put_back'))).toHaveLength(1);
	expect(said.find((s) => s.includes('island_not_put_back'))).toContain('put back broke');
	region.remove();
});

const HTML_THEN_READ = from_b64(inject('html_then_read_render_b64'));

test('an island whose hydrate failed keeps its {@html} content as a third party edited it, its kept widget, the typed value and the focus (#2437 review 8)', () => {
	expect(HTML_THEN_READ).toContain('<!--@html-->');
	const region = document.createElement('ogygia-region');
	region.innerHTML = HTML_THEN_READ;
	document.body.append(region);
	const note = region.querySelector('.note')!;
	note.append(document.createElement('s'));
	const keep = region.querySelector('[data-ogygia-keep]')!;
	const field = region.querySelector('input')!;
	field.focus();
	field.value = 'typed';
	const { value, error } = given_up_value();
	const mod = with_props(HtmlThenRead, { read: () => String(value.count) });
	expect(() => hydrate_island(region, '/html-then-read', mod, HTML_THEN_READ, true)).toThrow(error);
	expect(region.querySelector('.note'), 'the {@html} content’s own node').toBe(note);
	expect(note.querySelector('s'), 'with the third party’s edit').not.toBeNull();
	expect(region.querySelector('[data-ogygia-keep]'), 'the kept widget’s own node').toBe(keep);
	const after = region.querySelector('input')!;
	expect(after.value, 'what the visitor typed').toBe('typed');
	expect(document.activeElement).toBe(after);
	expect(said.filter((s) => s.includes('island_not_put_back'))).toEqual([]);
	region.remove();
});

test('an island whose hydrate failed with an element a script added that holds nothing puts the rest back and says nothing (#2437 review 8, review 10)', () => {
	const region = document.createElement('ogygia-region');
	region.innerHTML = KEPT_THEN_READ;
	document.body.append(region);
	region.querySelector('label')!.prepend(document.createElement('u'));
	const { value, error } = given_up_value();
	const mod = with_props(KeptThenRead, { read: () => String(value.count) });
	expect(() => hydrate_island(region, '/kept-then-read', mod, KEPT_THEN_READ, false)).toThrow(
		error
	);
	expect(said.filter((s) => s.includes('island_not_put_back'))).toEqual([]);
	region.remove();
});

test('an island whose lake release throws after a failed hydrate still fails with its own error, and says so (#2437 review 8)', () => {
	const region = document.createElement('ogygia-region');
	region.innerHTML = LAKE_THEN_READ;
	document.body.append(region);
	const link = boot_link() as unknown as Record<number, unknown>;
	const release = link[L_LAKE_RELEASE];
	link[L_LAKE_RELEASE] = () => {
		throw new Error('release broke');
	};
	const { value, error } = given_up_value();
	const mod = with_props(LakeThenRead, { read: () => String(value.count) });
	try {
		expect(() => hydrate_island(region, '/lake-then-read', mod, LAKE_THEN_READ, true)).toThrow(
			error
		);
	} finally {
		link[L_LAKE_RELEASE] = release;
	}
	expect(said.find((s) => s.includes('island_not_put_back'))).toContain('release broke');
	region.remove();
});

test('an island whose hydrate failed with a focused SVG element gives it the focus back (#2437 review 8)', () => {
	const { region, fail } = state_then_read();
	region.querySelector('svg')!.focus();
	expect(document.activeElement?.localName).toBe('svg');
	fail();
	expect(document.activeElement).toBe(region.querySelector('svg'));
	region.remove();
});

test('an island whose hydrate failed with no server copy kept (a region over 512 KB) says it was not put back (#2437 review 3)', () => {
	const region = document.createElement('ogygia-region');
	const ssr = '<!--[--><p>server</p><!--]-->';
	region.innerHTML = ssr;
	document.body.append(region);
	const { value, error } = given_up_value();
	const mod: Mod = {
		default: (() => value.count) as unknown as Component<Record<string, unknown>>
	};
	expect(() => hydrate_island(region, '/too-big', mod, null, true)).toThrow(error);
	expect(said.filter((s) => s.includes('island_not_put_back'))).toHaveLength(1);
});

test('an island whose hydrate failed keeps an open shadow root in its markup, its sheets, and the focus in a field inside it', () => {
	const html = '<p>before</p><x-shadow-host></x-shadow-host>';
	const region = document.createElement('ogygia-region');
	region.innerHTML = html;
	document.body.append(region);
	const root = region.querySelector('x-shadow-host')!.attachShadow({ mode: 'open' });
	root.innerHTML = '<b>in the shadow</b><input>';
	const sheet = new CSSStyleSheet();
	root.adoptedStyleSheets = [sheet];
	const field = root.querySelector('input')!;
	field.value = 'typed';
	field.focus();
	const throws = (() => {
		throw new Error('the component throws');
	}) as unknown as Component<Record<string, unknown>>;
	expect(() =>
		hydrate_island(region, '/shadow-then-throws', { default: throws }, html, true)
	).toThrow('the component throws');
	const now = region.querySelector('x-shadow-host')!.shadowRoot;
	expect(now?.querySelector('b')?.textContent).toBe('in the shadow');
	expect(now?.adoptedStyleSheets[0]).toBe(sheet);
	expect(now?.querySelector('input')?.value).toBe('typed');
	expect(now?.activeElement, 'the focus stays in the field').toBe(now?.querySelector('input'));
	expect(
		said.filter((s) => s.includes('island_not_put_back')),
		'nothing said lost'
	).toEqual([]);
});

test('an island whose component changed its region’s own attributes and then threw gets the attributes the region had before its hydrate', () => {
	const html = '<p>server</p>';
	const region = document.createElement('ogygia-region');
	region.setAttribute('wake', 'interaction');
	region.setAttribute('entry', '/attrs-then-throws');
	region.innerHTML = html;
	document.body.append(region);
	const before = [...region.attributes].map((a) => [a.name, a.value]);
	const changes = (() => {
		region.setAttribute('data-app', 'the component set it');
		region.setAttribute('wake', 'load');
		throw new Error('the component throws');
	}) as unknown as Component<Record<string, unknown>>;
	expect(() =>
		hydrate_island(region, '/attrs-then-throws', { default: changes }, html, true)
	).toThrow('the component throws');
	expect([...region.attributes].map((a) => [a.name, a.value])).toEqual(before);
});

test('an island whose component set its fields as properties and then threw gets the server’s fields back, with what the visitor typed', () => {
	const html = [
		'<input id="said" value="server"><input id="kept" value="server"><input id="ticked" type="checkbox">',
		'<select id="chosen"><option value="server">s</option><option value="client">c</option></select>',
		'<select id="grouped"><optgroup label="g"><option value="server">s</option><option value="client">c</option></optgroup></select>'
	].join('');
	const region = document.createElement('ogygia-region');
	region.innerHTML = html;
	document.body.append(region);
	region.querySelector<HTMLInputElement>('#kept')!.value = 'typed while it slept';
	const sets = (() => {
		const at = <T extends Element>(id: string) => region.querySelector<T>(`#${id}`);
		const said = at<HTMLInputElement>('said');
		if (said) said.value = 'client';
		const ticked = at<HTMLInputElement>('ticked');
		if (ticked) ticked.checked = true;
		const chosen = at<HTMLSelectElement>('chosen');
		if (chosen) chosen.value = 'client';
		const grouped = at<HTMLSelectElement>('grouped');
		if (grouped) grouped.value = 'client';
		throw new Error('the component throws');
	}) as unknown as Component<Record<string, unknown>>;
	expect(() =>
		hydrate_island(region, '/fields-then-throws', { default: sets }, html, true)
	).toThrow('the component throws');
	const at = <T extends Element>(id: string) => region.querySelector<T>(`#${id}`)!;
	expect({
		said: at<HTMLInputElement>('said').value,
		kept: at<HTMLInputElement>('kept').value,
		ticked: at<HTMLInputElement>('ticked').checked,
		chosen: at<HTMLSelectElement>('chosen').value,
		grouped: at<HTMLSelectElement>('grouped').value
	}).toEqual({
		said: 'server',
		kept: 'typed while it slept',
		ticked: false,
		chosen: 'server',
		grouped: 'server'
	});
});

test('an island whose component takes its region off the page and then throws gets the server HTML back in that region', () => {
	const html = '<p>server</p>';
	const region = document.createElement('ogygia-region');
	region.innerHTML = html;
	document.body.append(region);
	const thrown = new Error('the component throws');
	const leaves = (() => {
		region.remove();
		throw thrown;
	}) as unknown as Component<Record<string, unknown>>;
	expect(() =>
		hydrate_island(region, '/leaves-then-throws', { default: leaves }, html, true)
	).toThrow(thrown);
	expect(region.isConnected, 'the component took it off').toBe(false);
	expect(region.innerHTML, 'the server HTML, put back').toBe(html);
});

function shadow_region(html: string): HTMLElement {
	const region = document.createElement('ogygia-region');
	region.innerHTML = html;
	document.body.append(region);
	return region;
}

function fail_hydrate(region: HTMLElement, html: string): void {
	const throws = (() => {
		throw new Error('the component throws');
	}) as unknown as Component<Record<string, unknown>>;
	expect(() =>
		hydrate_island(region, '/shadow-then-throws', { default: throws }, html, true)
	).toThrow('the component throws');
}

test('an island whose hydrate failed keeps the light content a script slotted by hand into a shadow root', () => {
	const html = '<x-manual-slots><span>light</span></x-manual-slots>';
	const region = shadow_region(html);
	const host = region.querySelector('x-manual-slots')!;
	const root = host.attachShadow({ mode: 'open', slotAssignment: 'manual' });
	const slot = document.createElement('slot');
	root.append(slot);
	slot.assign(host.querySelector('span')!);
	fail_hydrate(region, html);
	const now = region.querySelector('x-manual-slots')!.shadowRoot!.querySelector('slot')!;
	expect(now.assignedNodes().map((n) => n.textContent)).toEqual(['light']);
	expect(said.filter((s) => s.includes('island_not_put_back'))).toEqual([]);
	region.remove();
});

test('an island whose hydrate failed keeps the very shadow root a script attached, so its listeners and the script’s reference still work', () => {
	const html = '<x-root-listens><b>light</b></x-root-listens>';
	const region = shadow_region(html);
	const root = region.querySelector('x-root-listens')!.attachShadow({ mode: 'open' });
	root.innerHTML = '<button>in the shadow</button>';
	let heard = 0;
	root.addEventListener('click', () => heard++);
	fail_hydrate(region, html);
	expect(region.querySelector('x-root-listens')!.shadowRoot, 'the same root').toBe(root);
	root.querySelector('button')!.click();
	expect(heard, 'the root’s own listener').toBe(1);
	region.remove();
});

const SCOPED =
	typeof (globalThis as { CustomElementRegistry?: unknown }).CustomElementRegistry === 'function' &&
	'customElementRegistry' in ShadowRoot.prototype;

test.runIf(SCOPED)(
	'an island whose hydrate failed keeps the scoped registry of a shadow root a script attached',
	() => {
		const html = '<x-scoped-root></x-scoped-root>';
		const region = shadow_region(html);
		const registry = new CustomElementRegistry();
		const root = region.querySelector('x-scoped-root')!.attachShadow({
			mode: 'open',
			customElementRegistry: registry
		} as ShadowRootInit);
		fail_hydrate(region, html);
		const now = region.querySelector('x-scoped-root')!.shadowRoot as ShadowRoot & {
			customElementRegistry?: unknown;
		};
		expect(now?.customElementRegistry).toBe(registry);
		expect(now).toBe(root);
		region.remove();
	}
);

test('an island whose hydrate failed with the focus inside a web component’s own shadow root moves no focus to the fresh component and names it lost (#2437 review 9)', () => {
	const html = '<x-probe2></x-probe2>';
	const region = shadow_region(html);
	const field = region.querySelector('x-probe2')!.shadowRoot!.querySelector('input')!;
	field.value = 'typed';
	field.focus();
	fail_hydrate(region, html);
	const now = region.querySelector('x-probe2')!;
	expect(now.shadowRoot?.activeElement ?? null, 'nothing focused in the fresh root').toBe(null);
	expect(document.activeElement).not.toBe(now);
	expect(said.filter((s) => s.includes('island_not_put_back')).join('')).toContain('x-probe2');
	region.remove();
});

test('an island whose hydrate failed keeps what the visitor typed in a field beside a kept shadow host that looks like the host’s own light field', () => {
	const html = '<x-beside-host><input></x-beside-host><input>';
	const region = shadow_region(html);
	const sleep = rootLife();
	watch_region(sleep, region);
	region.querySelector('x-beside-host')!.attachShadow({ mode: 'open' }).innerHTML = '<slot></slot>';
	(region.lastElementChild as HTMLInputElement).value = 'outer';
	fail_hydrate(region, html);
	sleep.close();
	expect((region.lastElementChild as HTMLInputElement).value).toBe('outer');
	expect(said.filter((s) => s.includes('island_not_put_back'))).toEqual([]);
	region.remove();
});

test('an island whose component changed a kept shadow host’s attributes and light content and then threw gets the server’s back on that host', () => {
	const html = '<x-host-changed class="server"><b>server</b></x-host-changed>';
	const region = shadow_region(html);
	const host = region.querySelector('x-host-changed')!;
	const root = host.attachShadow({ mode: 'open' });
	root.innerHTML = '<slot></slot>';
	const changes = (() => {
		host.className = 'client';
		host.querySelector('b')!.textContent = 'client';
		throw new Error('the component throws');
	}) as unknown as Component<Record<string, unknown>>;
	expect(() =>
		hydrate_island(region, '/host-changed-then-throws', { default: changes }, html, true)
	).toThrow('the component throws');
	expect(region.innerHTML).toBe(html);
	expect(region.querySelector('x-host-changed')!.shadowRoot, 'the same root').toBe(root);
	region.remove();
});

test('an island whose hydrate failed keeps a shadow root the server declared, with what the visitor typed in it', () => {
	const html = '<x-declared><template shadowrootmode="open"><input></template></x-declared>';
	const region = document.createElement('ogygia-region');
	region.setHTMLUnsafe(html);
	document.body.append(region);
	const root = region.querySelector('x-declared')!.shadowRoot!;
	root.querySelector('input')!.value = 'typed';
	fail_hydrate(region, html);
	const now = region.querySelector('x-declared')!.shadowRoot;
	expect(now, 'the same root').toBe(root);
	expect(now?.querySelector('input')?.value).toBe('typed');
	expect(said.filter((s) => s.includes('island_not_put_back'))).toEqual([]);
	region.remove();
});

test('an island whose hydrate failed keeps nested shadow hosts and one inside a contenteditable, each with its own root', () => {
	const html =
		'<x-outer-host><x-inner-host><input></x-inner-host></x-outer-host><div contenteditable="true"><x-edited-host></x-edited-host></div>';
	const region = shadow_region(html);
	const roots = ['x-outer-host', 'x-inner-host', 'x-edited-host'].map((tag) => {
		const root = region.querySelector(tag)!.attachShadow({ mode: 'open' });
		root.innerHTML = '<slot></slot>';
		return root;
	});
	fail_hydrate(region, html);
	expect(
		['x-outer-host', 'x-inner-host', 'x-edited-host'].map(
			(tag) => region.querySelector(tag)!.shadowRoot
		)
	).toEqual(roots);
	region.remove();
});

test('an island whose hydrate failed drops a script-attached closed shadow root on an unmarked host without warning, and keeps it when marked data-ogygia-keep (#2636)', () => {
	const html = '<x-closed></x-closed>';
	const region = shadow_region(html);
	const host = region.querySelector('x-closed')!;
	const root = host.attachShadow({ mode: 'closed' });
	root.innerHTML = '<input>';
	(root.querySelector('input') as HTMLInputElement).value = 'typed';
	fail_hydrate(region, html);
	expect(region.querySelector('x-closed')).not.toBe(host);
	expect(host.isConnected, 'the unmarked host and its closed root are gone').toBe(false);
	expect(put_back_said()).toEqual([]);
	region.remove();

	const kept_html = '<x-closed data-ogygia-keep></x-closed>';
	const kept_region = shadow_region(kept_html);
	const kept_host = kept_region.querySelector('x-closed')!;
	const kept_root = kept_host.attachShadow({ mode: 'closed' });
	kept_root.innerHTML = '<input>';
	const field = kept_root.querySelector('input') as HTMLInputElement;
	field.value = 'typed';
	fail_hydrate(kept_region, kept_html);
	expect(kept_region.querySelector('x-closed'), 'the marked host').toBe(kept_host);
	expect(
		(kept_root.querySelector('input') as HTMLInputElement).value,
		'what the visitor typed in the closed root'
	).toBe('typed');
	expect(put_back_said()).toEqual([]);
	kept_region.remove();
});

test('an island whose hydrate failed with a manual-slot shadow root on only one of two look-alike hosts drops both the root and the sibling input, and names both lost (#2638)', () => {
	const html = '<x-s7></x-s7><x-s7><input></x-s7>';
	const region = shadow_region(html);
	const sleep = rootLife();
	watch_region(sleep, region);
	const hosts = region.querySelectorAll('x-s7');
	const root = hosts[0].attachShadow({ mode: 'open', slotAssignment: 'manual' });
	root.innerHTML = '<slot></slot>';
	const field = hosts[1].querySelector('input')!;
	field.value = 'typed';
	fail_hydrate(region, html);
	sleep.close();
	const now = region.querySelector('x-s7')!;
	expect(now.shadowRoot, 'the manual root is gone').toBe(null);
	expect(region.querySelector('input')!.value, 'the typed input is gone').toBe('');
	expect(put_back_said().join('')).toContain('x-s7');
	expect(put_back_said().join('')).toContain('input');
	region.remove();
});

test('an island whose hydrate failed resets a kept open-root host attributes and light-child listeners to the server copy without warning (#2638)', () => {
	const html = '<x-open-kept class="server"><button>server</button></x-open-kept>';
	const region = shadow_region(html);
	const host = region.querySelector('x-open-kept')!;
	const root = host.attachShadow({ mode: 'open' });
	root.innerHTML = '<slot></slot>';
	host.setAttribute('aria-expanded', 'true');
	const button = host.querySelector('button')!;
	let clicked = 0;
	button.addEventListener('click', () => clicked++);
	fail_hydrate(region, html);
	const now = region.querySelector('x-open-kept')!;
	expect(now.shadowRoot, 'the script’s root stays').toBe(root);
	expect(now.hasAttribute('aria-expanded'), 'the script-set attribute is gone').toBe(false);
	expect(now.getAttribute('class')).toBe('server');
	now.querySelector('button')!.click();
	expect(clicked, 'the light child listener is gone').toBe(0);
	expect(put_back_said()).toEqual([]);
	region.remove();
});
