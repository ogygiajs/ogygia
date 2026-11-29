// The build's end through the plugin's own hooks, in the orders Kit 3 calls them, on real handoffs
// and a real output folder: a failed first build under watch, and an app build started over another.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Plugin, ResolvedConfig } from 'vite';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { build_handoff, BUILD_ENV } from '../src/handoff.ts';
import type * as BuildFiles from '../src/vite/build-files.ts';
import { image } from '../src/vite/index.ts';
import { app_with_sharp } from './fixtures.ts';

interface Held {
	before: () => Promise<void>;
}

const ends = vi.hoisted(() => {
	delete process.env.__OGYGIA_IMAGE_BUILD;
	const held: Held[] = [];
	const ran: string[] = [];
	return { held, ran };
});

vi.mock('../src/vite/build-files.ts', async (load) => {
	const real = await load<typeof BuildFiles>();
	return {
		...real,
		write_built: async (...args: Parameters<typeof real.write_built>) => {
			const name = `${args[6] === null || args[6] === undefined ? '' : 'late '}end`;
			ends.ran.push(`${name} starts`);
			await ends.held.shift()?.before();
			const named = await real.write_built(...args);
			ends.ran.push(`${name} over`);
			return named;
		}
	};
});

type Hook = (this: unknown, ...args: unknown[]) => unknown;

function hook(plugins: readonly Plugin[], plugin: string, name: string): Hook {
	const own = plugins.find((p) => p.name === plugin)![name as keyof Plugin] as
		| Hook
		| { handler: Hook };
	return typeof own === 'function' ? own : own.handler;
}

class App {
	readonly root = app_with_sharp(fs.mkdtempSync(path.join(os.tmpdir(), 'og-image-hooks-')));
	readonly output = path.join(this.root, '.svelte-kit/output');
	readonly server = path.join(this.output, 'server');
	readonly page = path.join(this.output, 'prerendered/pages/index.html');
	readonly #plugins = image();

	async resolved(): Promise<void> {
		fs.mkdirSync(path.join(this.output, 'client/_app'), { recursive: true });
		await hook(
			this.#plugins,
			'@ogygia/image:load',
			'configResolved'
		)({
			root: this.root,
			command: 'build',
			build: { outDir: this.server, ssr: false },
			define: { __SVELTEKIT_APP_DIR__: '"_app"' }
		} as unknown as ResolvedConfig);
	}

	#call(plugin: string, name: string, args: unknown[], watchMode: boolean): Promise<unknown> {
		const ctx = {
			meta: { watchMode },
			environment: { name: 'ssr', config: { build: { outDir: this.server } } },
			getFileName: (ref: string) => ref
		};
		return Promise.resolve(hook(this.#plugins, plugin, name).apply(ctx, args));
	}

	open = (): Promise<unknown> => this.#call('@ogygia/image:load', 'buildApp', [], false);
	close = (): Promise<unknown> => this.#call('@ogygia/image:build-end', 'buildApp', [], false);
	start = (watch = true): Promise<unknown> =>
		this.#call('@ogygia/image:load', 'buildStart', [], watch);
	write = (watch = true): Promise<unknown> =>
		this.#call('@ogygia/image:load', 'writeBundle', [{ dir: this.server }], watch);

	prerender(): void {
		fs.mkdirSync(path.dirname(this.page), { recursive: true });
		fs.writeFileSync(this.page, `<img src="${build_handoff()!.mark}/_app/immutable/og/x.webp">`);
	}

	html(): string {
		return fs.readFileSync(this.page, 'utf8');
	}
}

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 200));

function state(p: Promise<unknown>): Promise<string> {
	return Promise.race([
		p.then(
			() => 'done',
			(e: Error) => e.message
		),
		tick().then(() => 'pending')
	]);
}

function quiet<T>(p: Promise<T>): Promise<T> {
	void p.catch(() => {});
	return p;
}

function hold(): () => void {
	const gate = Promise.withResolvers<void>();
	ends.held.push({ before: () => gate.promise });
	return () => gate.resolve();
}

function fail_next(): void {
	ends.held.push({ before: () => Promise.reject(new Error('a file was not made')) });
}

let app: App;

beforeEach(async () => {
	delete process.env[BUILD_ENV];
	ends.held.length = 0;
	ends.ran.length = 0;
	app = new App();
	await app.resolved();
});

afterEach(() => {
	const left = build_handoff();
	if (left?.minted) fs.rmSync(path.dirname(left.minted), { recursive: true, force: true });
	delete process.env[BUILD_ENV];
	fs.rmSync(app.root, { recursive: true, force: true });
});

test('a watch rebuild after a first build that failed its prerender settles, late: the last buildApp never came', async () => {
	await app.open();
	await app.start();
	await app.write();
	await app.start();
	expect(await state(app.write())).toBe('done');
	expect(build_handoff()).toMatchObject({ late: true, mark: '' });
});

test('a watch rebuild after a first build that failed to compile ends late: no page it prerenders can hold the mark', async () => {
	await app.open();
	await app.start();
	await app.start();
	expect(await state(app.write())).toBe('done');
	expect(build_handoff()).toMatchObject({ late: true, mark: '' });
});

test("a new app build starts only once an old build's running end is over, and gets a handoff of its own", async () => {
	const release = hold();
	await app.open();
	await app.start(false);
	await app.write(false);
	const old = build_handoff()!.minted;
	const closed = app.close();
	await tick();
	const opened = app.open();
	expect(await state(opened)).toBe('pending');
	release();
	await closed;
	await opened;
	await app.start(false);
	expect(build_handoff()!.minted).not.toBe('');
	expect(build_handoff()!.minted).not.toBe(old);
});

test("an old build's rebuild never ends in a newer app build: it is refused out loud, with a code", async () => {
	await app.open();
	await app.start();
	await app.write();
	await app.close();
	await app.start();
	const release = hold();
	const running = quiet(app.write());
	const waiting = quiet(app.write());
	await tick();
	const opened = app.open();
	expect(await state(waiting)).toMatch(/\/e\/image_build_superseded/);
	release();
	await running;
	await opened;
	expect(ends.ran).toEqual(['end starts', 'end over', 'late end starts', 'late end over']);
});

test("a watch rebuild that starts while the first build's end runs waits for it, and gets a handoff of its own", async () => {
	const release = hold();
	await app.open();
	await app.start();
	await app.write();
	const old = build_handoff()!.minted;
	const closed = app.close();
	const started = app.start();
	expect(await state(started)).toBe('pending');
	release();
	await closed;
	await started;
	expect(build_handoff()!.minted).not.toBe('');
	expect(build_handoff()!.minted).not.toBe(old);
	await app.write();
	expect(ends.ran).toEqual(['end starts', 'end over', 'late end starts', 'late end over']);
});

test("every watch rebuild's server leg starts a handoff of its own, and ends it: none is handed the last rebuild's written one", async () => {
	await app.open();
	await app.start();
	await app.write();
	await app.close();
	for (let i = 0; i < 2; i++) {
		await app.start();
		expect(build_handoff()!.minted).not.toBe('');
		expect(build_handoff()!.late).toBeUndefined();
		await app.write();
		expect(build_handoff()).toMatchObject({ late: true, minted: '' });
	}
	expect(ends.ran.filter((ran) => ran === 'late end over')).toHaveLength(2);
});

test('a server leg written that never started owes an end no build holds: it fails with a code, never in silence', async () => {
	expect(await state(app.write())).toMatch(/\/e\/image_build_ended/);
});

test("a watched build's failed end fails this plugin's last buildApp, so the adapter never runs", async () => {
	await app.open();
	await app.start();
	await app.write();
	fail_next();
	await expect(app.close()).rejects.toThrow('a file was not made');
});

test('a watch rebuild that starts before the last buildApp (a slow hook between) runs the owed end first, and the last buildApp still passes', async () => {
	await app.open();
	await app.start();
	await app.write();
	app.prerender();
	await app.start();
	expect(app.html()).toBe('<img src="/_app/immutable/og/x.webp">');
	await app.close();
	await app.write();
	expect(ends.ran).toEqual(['end starts', 'end over', 'late end starts', 'late end over']);
});

test('an owed end a watch rebuild ran first and that failed fails the last buildApp too: its work is still owed', async () => {
	await app.open();
	await app.start();
	await app.write();
	fail_next();
	await expect(app.start()).rejects.toThrow('a file was not made');
	await expect(app.close()).rejects.toThrow('a file was not made');
});

test('a Kit 2 build (Vite builds the legs after the app build hooks) ends as its server leg is written, with the pages unmarked', async () => {
	await app.open();
	await app.close();
	await app.start(false);
	app.prerender();
	await app.write(false);
	expect(app.html()).toBe('<img src="/_app/immutable/og/x.webp">');
});
