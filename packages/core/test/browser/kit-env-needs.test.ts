// A REGION THAT NEEDS KIT'S PUBLIC ENV (KIT-PUBLIC-ENV, #2219, #2221): the server says
// `needs="env"` on a region whose code imports Kit's `$app/env/public`, and the runtime loads the
// region's app's `env.js` (Kit's own, `<base>/<app dir>/env.js`) before it runs the region's module,
// so Kit's patched module reads it as it first runs, wherever the region came from: the page, an
// answer, a prefetch. This app's is at `/_app/env.js`; a federated peer's beside its own files. The
// test server (`kit_env_files` in vitest.config.ts) serves each, and each app's reader as a chunk of
// that app. Each test reads its own copy of a reader (its own name).
import { afterEach, beforeEach, expect, test, vi, type MockInstance } from 'vitest';
import { observe } from '@ogygia/machine';
import { Downloads } from '@ogygia/tooling/vitest/downloads';
import { link_boot } from '../../src/runtime/boot-link.ts';
import { init } from '../../src/runtime/lazy-link.ts';
import { reset_load_scheduler } from '../../src/runtime/load-scheduler.ts';
import { is_warmed_module } from '../../src/runtime/island-warm.ts';
import { reset_document_painted } from '../../src/runtime/schedule.ts';
import { import_entry } from '../../src/runtime/entry-locations.ts';
import { needs_met, note_entry_needs, provide_need } from '../../src/runtime/region-needs.ts';

/** An app's region identity (`<app>/_app/ogygia/og-region.<name>.js`, absolute). */
const identity = (name: string, app = '') =>
	new URL(`${app}/_app/ogygia/og-region.${name}.js`, location.href).href;
/** An app's built reader (Kit's patched env module as a chunk of that app), absolute. */
const reader = (name: string, app = '') =>
	new URL(`${app}/_app/immutable/env-reader.${name}.js`, location.href).href;
const heard = new Downloads();
/** How many times this document downloaded `path`. */
const downloads = (path: string) => heard.named(new URL(path, location.href).href).length;
const read = async (url: string): Promise<Record<string, unknown>> =>
	((await import(/* @vite-ignore */ url)) as { env: Record<string, unknown> }).env;

const real_fetch = window.fetch;
let served = '';
let said: MockInstance<typeof console.warn>;
beforeEach(() => {
	reset_load_scheduler();
	reset_document_painted();
	init(link_boot());
	said = vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
	window.fetch = real_fetch;
	vi.restoreAllMocks();
});

test("a region that needs env waits for its app's env.js before its module runs, and its island reads it", async () => {
	note_entry_needs(identity('own'), 'env');
	await needs_met(identity('own'));
	expect(await read(reader('own'))).toEqual({ PUBLIC_REGION: 'own' });
	expect(said.mock.calls.flat().join(' ')).not.toContain('kit_env_missing');
});

test('the regions of one app load its env.js once for the document', async () => {
	for (const name of ['once-a', 'once-b']) note_entry_needs(identity(name), 'env');
	await Promise.all([needs_met(identity('once-a')), needs_met(identity('once-b'))]);
	expect(await read(reader('once-a'))).toEqual({ PUBLIC_REGION: 'own' });
	expect(await read(reader('once-b'))).toEqual({ PUBLIC_REGION: 'own' });
	expect(downloads('/_app/env.js')).toBe(1);
});

test("a federated peer's island reads the peer's env, loaded beside its own files, and the host's island still reads the host's", async () => {
	note_entry_needs(identity('peer', '/@peer'), 'env');
	await needs_met(identity('peer', '/@peer'));
	expect(await read(reader('peer', '/@peer'))).toEqual({ PUBLIC_REGION: 'peer' });
	expect(downloads('/@peer/_app/env.js')).toBe(1);
	note_entry_needs(identity('host'), 'env');
	await needs_met(identity('host'));
	expect(await read(reader('host'))).toEqual({ PUBLIC_REGION: 'own' });
});

test('an env.js that does not load: the wait still settles, and the island reads an empty env and says kit_env_missing (unfetched)', async () => {
	note_entry_needs(identity('gone', '/@gone'), 'env');
	await expect(needs_met(identity('gone', '/@gone'))).resolves.toBeUndefined();
	expect(await read(reader('gone', '/@gone'))).toEqual({});
	await expect.poll(() => said.mock.calls.flat().join(' ')).toContain('kit_env_missing');
	expect(said.mock.calls.flat().join(' ')).toContain('unfetched');
});

test("an identity that is no URL has no home: it is the document's own app, and its wait still settles", async () => {
	const { env_home } = await import('../../src/runtime/kit-env.ts');
	expect(env_home('http://[no-url')).toBeNull();
	note_entry_needs('http://[no-url', 'env');
	await expect(needs_met('http://[no-url')).resolves.toBeUndefined();
});

test("a need whose loader's chunk does not come: the wait still settles, and the module runs", async () => {
	provide_need('lost-loader', () => Promise.reject(new Error('chunk did not load')));
	note_entry_needs(identity('lost-loader'), 'lost-loader');
	await expect(needs_met(identity('lost-loader'))).resolves.toBeUndefined();
});

test('a region that lists no need, or one the runtime does not know, waits for nothing', async () => {
	expect(needs_met(identity('none'))).toBeNull();
	note_entry_needs(identity('future'), 'paint-fonts');
	expect(needs_met(identity('future'))).toBeNull();
});

test('an island the runtime imports by its identity waits for its env first', async () => {
	const entry = reader('imported');
	note_entry_needs(entry, 'env');
	const module = await import_entry<{ env: Record<string, unknown> }>(entry);
	expect(module.env).toEqual({ PUBLIC_REGION: 'own' });
});

test('a prefetch from a page that needs no env: the island it warms, whose region needs env, reads it', async () => {
	const entry = reader('prefetched');
	served = `<!doctype html><html><head></head><body><ogygia-region wake="load" entry="${entry}" needs="env"><p>next</p></ogygia-region></body></html>`;
	window.fetch = async () =>
		new Response(served, {
			status: 200,
			headers: { 'content-type': 'text/html', 'cache-control': 'private, max-age=60' }
		});
	const nav = await import('../../src/runtime/router-nav.ts');
	await nav.fetch_page(new URL('/kit-env-needs-next', location.href).href, undefined, 'prefetch');
	await expect.poll(() => is_warmed_module(entry), { timeout: 2_000 }).toBe(true);
	expect(await read(entry)).toEqual({ PUBLIC_REGION: 'own' });
	expect(said.mock.calls.flat().join(' ')).not.toContain('kit_env_missing');
});

test("an app's env.js load not kept is loaded again on the next ask, and one whose keep ran out is loaded again too", async () => {
	const moves: string[] = [];
	const off = observe((name, from, to) => {
		if (name === 'kit env' && to) moves.push(`${from.kind} -> ${to.kind}`);
	});
	const platform = globalThis as { buggify?: (point: string) => boolean };
	const ask = async (name: string) => {
		note_entry_needs(identity(name, '/@steps'), 'env');
		await needs_met(identity(name, '/@steps'));
	};
	try {
		// (the simulator's buggify points: an answer not kept, then a keep that ran out at an ask)
		platform.buggify = (point) => point === 'flights.not-kept';
		await ask('steps-a');
		delete platform.buggify;
		await ask('steps-b');
		platform.buggify = (point) => point === 'flights.evicted-early';
		await ask('steps-c');
		delete platform.buggify;
		expect(moves).toEqual(['flying -> gone', 'flying -> kept', 'kept -> gone', 'flying -> kept']);
	} finally {
		delete platform.buggify;
		off();
	}
});
