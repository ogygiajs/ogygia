// The build's end through the plugin's own hooks, in the orders Kit and Vite call them, on real
// handoffs and a real output folder with prerendered pages in it: failed builds and the rebuilds
// after them, and one builder asked again, whatever the build before it left.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import type { Plugin, ResolvedConfig } from 'vite';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { marked_files } from '../e2e/marks.ts';
import { build_handoff, BUILD_ENV, type EndedRun, type OpenRun } from '../src/handoff.ts';
import { recipe_path, recipe_tail } from '../src/recipe.ts';
import { remoteImage } from '../src/remote-image.ts';
import { FileStore, note_built } from '../src/store.ts';
import type * as BuildFiles from '../src/vite/build-files.ts';
import { Cards } from '../src/vite/card.ts';
import { image, sharp, type ImagePluginOptions } from '../src/vite/index.ts';
import { remote_src } from '../src/vite/remote.ts';
import { app_with_sharp, id_of, make_images } from './fixtures.ts';
import { end_order } from './hook-order.ts';
import { remove_dir } from './remove-dir.ts';

const ends = vi.hoisted(() => {
	delete process.env.__OGYGIA_IMAGE_BUILD;
	const held: (() => Promise<void>)[] = [];
	const ran: string[] = [];
	return { held, ran };
});

const photo = vi.hoisted(() => ({ file: '', dir: '' }));

vi.mock('../src/vite/remote.ts', async (load) => {
	const real = await load<Record<string, unknown>>();
	return {
		...real,
		RemoteImages: class {
			readonly hosts = ['https://images.example.com'];
			names(): string[] {
				return [];
			}
			file(dir: string, url: string): Promise<string> {
				photo.dir = dir;
				return url.includes('gone')
					? Promise.reject(new Error('the host answered 404'))
					: Promise.resolve(photo.file);
			}
		}
	};
});

vi.mock('../src/vite/build-files.ts', async (load) => {
	const real = await load<typeof BuildFiles>();
	return {
		...real,
		write_built: async (...args: Parameters<typeof real.write_built>) => {
			ends.ran.push('end starts');
			await ends.held.shift()?.();
			const done = await real.write_built(...args);
			ends.ran.push(ended().late ? 'late end over' : 'end over');
			return done;
		}
	};
});

/** The run the environment holds, whose end has not run. */
function open_run(): OpenRun {
	const held = build_handoff();
	if (held?.kind !== 'open') throw new Error(`the environment holds no open run: ${held?.kind}`);
	return held;
}

/** The run the environment holds, whose end has run: it has no notes and no mark. */
function ended(): EndedRun {
	const held = build_handoff();
	if (held?.kind !== 'ended') throw new Error(`the environment holds no ended run: ${held?.kind}`);
	return held;
}

type Hook = (this: unknown, ...args: unknown[]) => unknown;

function handler(hook: unknown): Hook | null {
	if (typeof hook === 'function') return hook as Hook;
	return (hook as { handler?: Hook } | undefined)?.handler ?? null;
}

function order_of(hook: unknown): string {
	return (typeof hook === 'object' && (hook as { order?: string } | null)?.order) || 'normal';
}

/** One bundle of one environment, with the plugins its `options` hooks gave it, as the bundler runs
 *  them: every hook of one bundle reads one plugin list, and is handed one object of each kind of
 *  options, in every rebuild too. */
class Bundle {
	readonly #plugins: Plugin[];
	readonly #ctx: object;
	readonly #dir: string;
	readonly #input = {};
	readonly #out: { dir: string };

	constructor(plugins: readonly Plugin[], name: string, dir: string, watch: boolean, own = dir) {
		this.#dir = dir;
		this.#out = { dir };
		this.#ctx = {
			meta: { watchMode: watch },
			environment: { name, config: { build: { outDir: own } } },
			getFileName: (ref: string) => ref
		};
		let raw = { plugins: [...plugins] };
		for (const order of ['pre', 'normal', 'post'])
			for (const { options } of plugins)
				if (order_of(options) === order)
					raw = (handler(options)?.call(this.#ctx, raw) as typeof raw | null | undefined) ?? raw;
		this.#plugins = raw.plugins;
	}

	/** A bundle another plugin builds of some of this one's plugins, in no folder of the build's. */
	nested(watch: boolean, kept: (plugin: Plugin) => boolean): Bundle {
		const dir = path.join(path.dirname(this.#dir), '../nested/server');
		return new Bundle(this.#plugins.filter(kept), 'ssr', dir, watch, this.#dir);
	}

	async #run(
		name: 'buildStart' | 'renderStart' | 'generateBundle' | 'writeBundle' | 'closeBundle',
		...args: unknown[]
	) {
		for (const order of ['pre', 'normal', 'post'])
			for (const plugin of this.#plugins) {
				const hook = plugin[name as keyof Plugin];
				if (order_of(hook) === order) await handler(hook)?.call(this.#ctx, ...args);
			}
	}

	plugin(name: string): Plugin {
		return this.#plugins.find((plugin) => plugin.name === name)!;
	}

	start = (): Promise<void> => this.#run('buildStart', this.#input);

	async generate(): Promise<void> {
		await this.#run('renderStart', this.#out, this.#input);
		await this.#run('generateBundle', this.#out, {});
	}

	write_hooks = (): Promise<void> => this.#run('writeBundle', this.#out, {});

	async write(): Promise<void> {
		await this.generate();
		await this.write_hooks();
	}

	/** Vite closes a bundle however it ended, with `error` if its compile failed; under watch, at the
	 *  end of each build that was written or did not compile. */
	close = (error?: Error): Promise<void> => this.#run('closeBundle', error);

	async built(): Promise<void> {
		await this.start();
		await this.write();
		await this.close();
	}
}

/** One `builder.buildApp()`: Vite calls every hook of it with one context of its own. */
class AppBuild {
	readonly #plugins: readonly Plugin[];
	readonly #ctx = {};

	constructor(plugins: readonly Plugin[]) {
		this.#plugins = plugins;
	}

	async #run(order: string): Promise<void> {
		for (const plugin of this.#plugins)
			if (order_of(plugin.buildApp) === order) await handler(plugin.buildApp)?.call(this.#ctx, {});
	}

	open = (): Promise<void> => this.#run('pre');
	/** The last hook before the adapter's. */
	close = (): Promise<void> => this.#run('post');
}

class App {
	readonly root = app_with_sharp(fs.mkdtempSync(path.join(os.tmpdir(), 'og-image-hooks-')));
	readonly output = path.join(this.root, '.svelte-kit/output');
	readonly prerendered = path.join(this.output, 'prerendered');
	readonly plugins: Plugin[];

	constructor(options: ImagePluginOptions = {}) {
		this.plugins = image({ remote: { hosts: ['https://images.example.com'] }, ...options });
	}

	async resolved(): Promise<void> {
		fs.mkdirSync(path.join(this.output, 'client/_app'), { recursive: true });
		await handler(this.plugins.find((p) => p.name === '@ogygia/image:load')!.configResolved)!.call(
			{},
			{
				root: this.root,
				command: 'build',
				build: { outDir: path.join(this.output, 'server'), ssr: false },
				define: { __SVELTEKIT_APP_DIR__: '"_app"' }
			} as unknown as ResolvedConfig
		);
	}

	build(): AppBuild {
		return new AppBuild(this.plugins);
	}

	bundle(watch: boolean, name = 'ssr'): Bundle {
		const dir = path.join(this.output, name === 'ssr' ? 'server' : name);
		return new Bundle(this.plugins, name, dir, watch);
	}

	/** A prerender worker of this moment: it copies the environment as it starts. */
	prerenderer(): (file?: string) => void {
		const { mark } = open_run();
		return (file = 'pages/index.html') => {
			const at = path.join(this.prerendered, file);
			fs.mkdirSync(path.dirname(at), { recursive: true });
			fs.writeFileSync(at, `<img src="${mark}/_app/immutable/og/x.webp">`);
		};
	}

	prerender(file?: string): void {
		this.prerenderer()(file);
	}

	/** The prerender names a remote image: `gone` ones answer 404. */
	names(src: string): string {
		const cover = remoteImage(`https://images.example.com/${src}`, { width: 2400, height: 1600 });
		const recipe = {
			...cover,
			width: 64,
			height: 43,
			format: 'webp' as const,
			from: 'remote' as const
		};
		note_built(open_run().minted, recipe_path(recipe, recipe_tail(recipe, [''])));
		return cover.id;
	}

	html(file = 'pages/index.html'): string {
		return fs.readFileSync(path.join(this.prerendered, file), 'utf8');
	}

	marked(): string[] {
		fs.mkdirSync(this.prerendered, { recursive: true });
		return marked_files(this.output, ['prerendered']).marked;
	}
}

const UNMARKED = '<img src="/_app/immutable/og/x.webp">';

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 100));

function state(p: Promise<unknown>): Promise<string> {
	return Promise.race([
		p.then(
			() => 'done',
			(e: Error) => e.message
		),
		tick().then(() => 'pending')
	]);
}

function hold(): () => void {
	const gate = Promise.withResolvers<void>();
	ends.held.push(() => gate.promise);
	return () => gate.resolve();
}

let app: App;
let said: string[];

beforeEach(async () => {
	photo.file = (await make_images()).jpg;
	delete process.env[BUILD_ENV];
	ends.held.length = 0;
	ends.ran.length = 0;
	said = [];
	for (const level of ['error', 'warn'] as const)
		vi.spyOn(console, level).mockImplementation((m: unknown) => void said.push(String(m)));
	app = new App();
	await app.resolved();
});

afterEach(() => {
	vi.restoreAllMocks();
	const left = build_handoff();
	if (left?.kind === 'open') remove_dir(path.dirname(left.minted));
	delete process.env[BUILD_ENV];
	remove_dir(app.root);
});

// A first app build under watch, its server leg written and one page prerendered.
async function watched(): Promise<{ build: AppBuild; server: Bundle }> {
	const build = app.build();
	await build.open();
	const server = app.bundle(true);
	await server.built();
	app.prerender();
	return { build, server };
}

test('a watch rebuild after a first build that failed its prerender settles, late: the last buildApp never came', async () => {
	const { server } = await watched();
	await server.start();
	expect(await state(server.write())).toBe('done');
	expect(ended().late).toBe(true);
	expect(app.html()).toBe(UNMARKED);
});

test('a watch rebuild after a first build that failed to compile ends late: no page it prerenders can hold the mark', async () => {
	await app.build().open();
	const server = app.bundle(true);
	await server.start();
	await server.start();
	expect(await state(server.write())).toBe('done');
	expect(ended().late).toBe(true);
});

for (const file of ['pages/cms.html', 'pages/index.html', 'dependencies/feed.xml', 'data/a/b.json'])
	test(`an end that fails leaves no marked output (${file}), so no later rebuild can publish it`, async () => {
		const { build, server } = await watched();
		app.prerender(file);
		app.names('gone.jpg');
		await expect(build.close()).rejects.toThrow('answered 404');
		expect(app.marked()).toEqual([]);
		await server.built();
		expect(app.marked()).toEqual([]);
		await server.built();
		expect(app.marked()).toEqual([]);
	});

test('a page that keeps its mark (it escaped the URL) fails the end and leaves no marked output, its other pages too', async () => {
	const { build } = await watched();
	const { mark } = open_run();
	for (const name of ['a', 'z']) app.prerender(`pages/${name}.html`);
	fs.writeFileSync(
		path.join(app.prerendered, 'pages/escaped.html'),
		`<a href="/share?image=${encodeURIComponent(mark)}">share</a>`
	);
	await expect(build.close()).rejects.toThrow(/\/e\/image_mark_left/);
	expect(app.marked()).toEqual([]);
});

/** A Kit 2 server leg, one page prerendered: Vite builds it once the app build hooks are over. */
async function kit2(watch: boolean): Promise<Bundle> {
	const build = app.build();
	await build.open();
	await build.close();
	const server = app.bundle(watch);
	await server.start();
	app.prerender();
	return server;
}

test("on Kit 2, a server leg whose end fails deletes nothing, and its close runs every plugin's closeBundle", async () => {
	const cleans = vi.fn();
	app.plugins.push({ name: 'cleans', closeBundle: cleans });
	const server = await kit2(false);
	const html = app.html();
	app.names('gone.jpg');
	await expect(server.write()).rejects.toThrow('answered 404');
	await server.close();
	expect(cleans).toHaveBeenCalledOnce();
	expect(app.html()).toBe(html);
	expect(build_handoff()!.kind).toBe('ended');
});

/** Another plugin, whose writeBundle fails while `broken.now` is set. */
function breaks(): { now: string } {
	const broken = { now: 'the other plugin failed' };
	app.plugins.push({
		name: 'other',
		writeBundle() {
			if (broken.now) throw new Error(broken.now);
		}
	});
	return broken;
}

test("on Kit 2 under watch, a build after one another plugin's writeBundle failed before the end ends with every page unmarked, and says nothing of it", async () => {
	const broken = breaks();
	const server = await kit2(true);
	await expect(server.write()).rejects.toThrow('the other plugin failed');
	await server.close();
	broken.now = '';
	await server.built();
	expect(app.html()).toBe(UNMARKED);
	expect(said).toEqual([]);
	expect(ends.ran).toEqual(['end starts', 'end over']);
});

test("a server leg leaves every other plugin as it is, the very object: one whose writeBundle cannot be set (a getter, a frozen class), and one whose hook's order is set late", () => {
	class Got {
		readonly name = 'got';
		get writeBundle(): () => void {
			return () => {};
		}
	}
	class Frozen {
		readonly name = 'frozen';
		writeBundle(): void {}
	}
	Object.freeze(Frozen.prototype);
	const late: Plugin = { name: 'late', writeBundle: { handler() {} } };
	const others = [new Got(), new Frozen(), late];
	app.plugins.push(...others);
	const server = app.bundle(false);
	for (const other of others) expect(server.plugin(other.name)).toBe(other);
});

type OptionsOf = (plugins: Plugin[], first: Plugin[]) => Plugin[];

const COPIES: OptionsOf = (plugins) => plugins.map((p) => ({ ...p }));

/** What another plugin's `options` hooks may do with a bundle's plugins and keep the image ones. */
const LISTS: Readonly<Record<string, OptionsOf>> = {
	'the ones the config lists': (plugins) =>
		plugins.filter((p) => !p.name.startsWith('@') || app.plugins.some((q) => q.name === p.name)),
	'the ones it had first, and one of its own': (_, first) => [...first, { name: 'mine' }],
	'the ones it had first': (_, first) => first,
	'one more': (plugins) => [...plugins, { name: 'more' }],
	'copies of them': COPIES,
	'copies of them with names of their own': (plugins) =>
		COPIES(plugins, []).map((p) => ({ ...p, name: `copy of ${p.name}` }))
};

/** A plugin whose `options` hooks keep the plugins a bundle starts with and give it `of` them. */
function listing(of: OptionsOf): void {
	let first: Plugin[] = [];
	const keeps: Plugin = {
		name: 'keeps',
		options: { order: 'pre', handler: (raw) => void (first = raw.plugins as Plugin[]) }
	};
	const gives: Plugin = {
		name: 'gives',
		options: {
			order: 'post',
			handler: (raw) => ({ ...raw, plugins: of(raw.plugins as Plugin[], first) })
		}
	};
	app.plugins.push(keeps, gives);
}

for (const [what, of] of Object.entries(LISTS))
	for (const kit of [2, 3])
		for (const watch of [false, true])
			test(`on Kit ${kit}${watch ? ' under watch' : ''}, a server leg whose bundle another plugin's options hook gives ${what} ends all the same: no page keeps the mark, and an image that cannot be made fails the build`, async () => {
				listing(of);
				for (const gone of [false, true]) {
					const build = app.build();
					await build.open();
					if (kit === 2) await build.close();
					const server = app.bundle(watch);
					await server.start();
					app.prerender();
					if (gone) app.names('gone.jpg');
					const written = server.write();
					const ended_by = kit === 2 ? written : written.then(() => build.close());
					if (gone) await expect(ended_by).rejects.toThrow('answered 404');
					else await ended_by;
					if (!gone) expect(app.html()).toBe(UNMARKED);
					await server.close();
				}
			});

test("under watch, a bundle another plugin builds with the server leg's own plugins, loader or no loader, watched or not, is no rebuild of it, and runs no end of it", async () => {
	for (const watch of [false, true])
		for (const all of [false, true]) {
			ends.ran.length = 0;
			const build = app.build();
			await build.open();
			await app.bundle(true, 'client').built();
			const server = app.bundle(true);
			await server.start();
			const run = open_run();
			const nested = server.nested(watch, (p) => all || p.name !== '@ogygia/image:load');
			await nested.start();
			await nested.generate();
			await nested.close();
			expect(open_run()).toEqual(run);
			await server.write();
			app.prerender();
			expect(ends.ran).toEqual([]);
			await build.close();
			expect(ends.ran).toEqual(['end starts', 'end over']);
			expect(app.html()).toBe(UNMARKED);
		}
});

test("under watch, a bundle another plugin builds with the server leg's own plugins once the leg is written, watched or not, written or not, in every build, has no run and ends nothing: the leg's own end is made, and each rebuild ends late", async () => {
	for (const watch of [false, true])
		for (const writes of [false, true]) {
			const build = app.build();
			await build.open();
			const server = app.bundle(true);
			await server.start();
			await server.write();
			const nested = async (): Promise<void> => {
				const env = process.env[BUILD_ENV];
				const bundle = server.nested(watch, () => true);
				await bundle.start();
				await (writes ? bundle.write() : bundle.generate());
				await bundle.close();
				expect(process.env[BUILD_ENV]).toBe(env);
			};
			await nested();
			app.prerender();
			await build.close();
			expect(app.html()).toBe(UNMARKED);
			await nested();
			for (let i = 0; i < 2; i++) {
				await server.start();
				await nested();
				await server.write();
				await nested();
				expect(ended().late).toBe(true);
			}
		}
});

/** Another plugin hands the image plugin's buildStart a copy of the bundle's options each time. */
function copied_options(): void {
	const loader = app.plugins.find((p) => p.name === '@ogygia/image:load')!;
	const own = handler(loader.buildStart)!;
	loader.buildStart = function (options) {
		return own.call(this, { ...options }) as void;
	};
}

test("under watch, a bundle another plugin starts with the server leg's own plugins before the leg is written, and writes to another folder after, ends nothing: every page is the leg's end's", async () => {
	for (const watch of [false, true]) {
		const build = app.build();
		await build.open();
		const server = app.bundle(true);
		await server.start();
		const nested = server.nested(watch, () => true);
		await nested.start();
		await server.write();
		await nested.write();
		app.prerender();
		await build.close();
		expect(app.html()).toBe(UNMARKED);
	}
});

for (const first of ['nested', 'server', 'server, its code made,'])
	test(`under watch, a server leg whose buildStart another plugin hands a copy of the options rebuilds as itself, though another plugin generated a bundle with its plugins beside it (the ${first} one started first)`, async () => {
		copied_options();
		await app.build().open();
		const server = app.bundle(true);
		const nested = server.nested(false, () => true);
		const generated = async (): Promise<void> => {
			await nested.start();
			await nested.generate();
		};
		if (first === 'nested') await generated();
		await server.start();
		if (first === 'server') await generated();
		await server.generate();
		if (first === 'server, its code made,') await generated();
		await server.write_hooks();
		app.prerender();
		await server.start();
		expect(app.html()).toBe(UNMARKED);
		await server.write();
		expect(ended().late).toBe(true);
	});

for (const watch of [false, true])
	test(`an app build after a watched one, its options copied too, is as a first one (${watch ? 'watched' : 'not watched'})`, async () => {
		copied_options();
		const { build } = await watched();
		await build.close();
		const next = app.build();
		await next.open();
		await app.bundle(watch).built();
		if (!watch) await app.bundle(false).built();
		app.prerender();
		await next.close();
		expect(app.html()).toBe(UNMARKED);
		expect(ended().late).toBe(undefined);
	});

test('under watch, a server leg whose buildStart another plugin hands a copy of the options each time rebuilds as one it does not: an owed end is made, and each rebuild ends late', async () => {
	copied_options();
	for (const closes of [false, true]) {
		const { build, server } = await watched();
		if (closes) await build.close();
		for (let i = 0; i < 2; i++) {
			await server.start();
			expect(app.html()).toBe(UNMARKED);
			await server.write();
			expect(ended().late).toBe(true);
		}
	}
});

test("under watch, a bundle another plugin builds with the server leg's own plugins as a rebuild's code is made leaves that rebuild's end late", async () => {
	const { build, server } = await watched();
	await build.close();
	await server.start();
	const nested = server.nested(false, () => true);
	await nested.start();
	await nested.generate();
	await nested.close();
	await server.write();
	expect(ended().late).toBe(true);
});

test('a server leg whose hooks another plugin calls with options of its own still ends as it is written', async () => {
	const server = await kit2(false);
	const { writeBundle } = server.plugin('@ogygia/image:load');
	const environment = { name: 'ssr', config: { build: { outDir: 'server' } } };
	const ctx = { meta: { watchMode: false }, environment, getFileName: (ref: string) => ref };
	await handler(writeBundle)!.call(ctx, { dir: path.join(app.output, 'server') }, {});
	expect(app.html()).toBe(UNMARKED);
});

test('under watch, an image that cannot be made is the error of its build, though a marked page cannot be deleted: that is said too', async () => {
	const server = await kit2(true);
	app.names('gone.jpg');
	const rm = fs.rmSync;
	vi.spyOn(fs, 'rmSync').mockImplementation((at, options) => {
		if (String(at).startsWith(app.prerendered)) throw new Error('EACCES: permission denied');
		rm(at, options);
	});
	await expect(server.write()).rejects.toThrow('answered 404');
	expect(said.filter((s) => s.includes('EACCES: permission denied'))).toHaveLength(1);
});

test("a writeBundle that fails after the build's end ran ends nothing again", async () => {
	app.plugins.push({
		name: 'other',
		writeBundle: {
			order: 'post',
			handler() {
				throw new Error('the other plugin failed');
			}
		}
	});
	const server = await kit2(false);
	await expect(server.write()).rejects.toThrow('the other plugin failed');
	await server.close();
	expect(ends.ran).toEqual(['end starts', 'end over']);
	expect(said).toEqual([]);
});

test("on Kit 3, another plugin's writeBundle that fails the server leg ends nothing: it has prerendered nothing, and the app build stops there", async () => {
	for (const watch of [false, true]) {
		breaks();
		await app.build().open();
		const server = app.bundle(watch);
		await server.start();
		await expect(server.write()).rejects.toThrow('the other plugin failed');
		await server.close();
		expect(ends.ran).toEqual([]);
	}
});

test("on Kit 3, a watch rebuild another plugin's writeBundle fails ends nothing: no prerender of it comes", async () => {
	const broken = breaks();
	broken.now = '';
	const { build, server } = await watched();
	await build.close();
	ends.ran.length = 0;
	broken.now = 'the other plugin failed';
	await server.start();
	await expect(server.write()).rejects.toThrow('the other plugin failed');
	expect(ends.ran).toEqual([]);
});

test('on Kit 2 under watch, a close of the build before that comes late, as the next one prerenders, ends nothing of it: it ends as it is written, with every page it prerendered', async () => {
	const server = await kit2(true);
	await server.write();
	await server.start();
	const run = open_run();
	await server.generate();
	app.prerender();
	await server.close();
	expect(ends.ran).toEqual(['end starts', 'end over']);
	expect(open_run()).toEqual(run);
	app.prerender('pages/later.html');
	await server.write_hooks();
	expect(app.html()).toBe(UNMARKED);
	expect(app.html('pages/later.html')).toBe(UNMARKED);
	await server.close();
	expect(said).toEqual([]);
});

test('on Kit 3 under watch, a close of the build before that comes late, as the next one is written, ends nothing of it: it ends as it is written', async () => {
	const { build, server } = await watched();
	await build.close();
	await server.start();
	await server.generate();
	await server.close();
	await server.write_hooks();
	expect(ended().late).toBe(true);
	expect(ends.ran).toEqual(['end starts', 'end over', 'end starts', 'late end over']);
});

test("in a real build, the server leg's end starts only once Kit 2's writeBundle, which prerenders, is over, even listed after it", async () => {
	const loader = image({ encoder: sharp() }).find((p) => p.name === '@ogygia/image:load')!;
	expect(await end_order(loader, 'writeBundle')).toEqual(['kit starts', 'kit over', 'ours starts']);
});

test("the server leg's end comes after Kit's writeBundle, which prerenders on Kit 2", () => {
	const loader = app.bundle(false).plugin('@ogygia/image:load');
	expect(loader.writeBundle).toMatchObject({ order: 'post', sequential: true });
});

test('Kit 2 watch rebuilds that fail to compile after one whose images could not be made say nothing of it (its own build did), fail no close (Vite catches nothing there) and find no marked page', async () => {
	const server = await kit2(true);
	app.names('gone.jpg');
	await expect(server.write()).rejects.toThrow('answered 404');
	await server.close();
	expect(app.marked()).toEqual([]);
	for (let i = 0; i < 2; i++) {
		await server.start();
		await server.close(new Error('no compile'));
	}
	expect(said.filter((s) => s.includes('image_owed_end'))).toEqual([]);
	expect(app.marked()).toEqual([]);
});

test('a build that fails as its code is made, before it prerenders, ends nothing as it closes, and the next one ends its own pages', async () => {
	for (const watch of [false, true]) {
		ends.ran.length = 0;
		const build = app.build();
		await build.open();
		await build.close();
		const server = app.bundle(watch);
		await server.start();
		await server.generate();
		await server.close();
		expect(ends.ran).toEqual([]);
		const next = watch ? server : app.bundle(false);
		await next.start();
		app.prerender();
		await next.write();
		expect(app.html()).toBe(UNMARKED);
	}
});

test('on Kit 2, an app build after one that has not ended its leg keeps the run they share, as a nested build does', async () => {
	await kit2(false);
	const run = open_run();
	await app.build().open();
	expect(open_run()).toEqual(run);
});

/** Is a file noted in the run `minted` is of made ahead (its head start)? */
async function head_start(minted: string): Promise<boolean> {
	const found = vi.spyOn(FileStore.prototype, 'find');
	note_built(minted, `${await id_of(photo.file)}-64x43/_app/immutable/assets/h.Ab12.jpg.webp`);
	await tick();
	const made = found.mock.calls.length > 0;
	found.mockRestore();
	remove_dir(path.dirname(minted));
	return made;
}

test('a watch rebuild after a first build that failed to compile drops its run: nothing is made ahead for it', async () => {
	await app.build().open();
	const server = app.bundle(true);
	await server.start();
	const { minted } = open_run();
	await server.start();
	expect(build_handoff()!.kind).toBe('served');
	expect(await head_start(minted)).toBe(false);
});

test("a server leg notes where each card's chunk went as it is written, so its end can draw it", async () => {
	const noted = vi.spyOn(Cards.prototype, 'written');
	const server = await kit2(false);
	await server.write();
	expect(noted.mock.calls.map(([dir]) => dir)).toEqual([path.join(app.output, 'server')]);
	expect(noted.mock.calls[0]![1]('card-ref')).toBe('card-ref');
});

test("an app without SvelteKit's paths ends nothing, and fails no hook", async () => {
	await handler(app.plugins.find((p) => p.name === '@ogygia/image:load')!.configResolved)!.call(
		{},
		{
			root: app.root,
			command: 'build',
			build: { outDir: path.join(app.output, 'server'), ssr: false },
			define: {}
		} as unknown as ResolvedConfig
	);
	await app.bundle(false).built();
	expect(ends.ran).toEqual([]);
});

test('a server build nested in another that shares its run, and that fails to compile, ends nothing of the outer one', async () => {
	const server = await kit2(false);
	const outer = open_run();
	const nested = app.bundle(false);
	await nested.start();
	expect(open_run()).toEqual(outer);
	await nested.close(new Error('no compile'));
	expect(open_run()).toEqual(outer);
	await server.write();
	expect(app.html()).toBe(UNMARKED);
});

test('a watch rebuild that failed to compile keeps the names of the files the build has made', async () => {
	const { build, server } = await watched();
	const id = app.names('cover.jpg');
	await build.close();
	await server.start();
	await server.close();
	expect(ended().renamed).toEqual({ [id]: await id_of(photo.file) });
});

test("a failed prerender's images that cannot be made say so and stop no mended rebuild: it starts, ends late and leaves no marked output", async () => {
	const { server } = await watched();
	app.names('gone.jpg');
	expect(await state(server.start())).toBe('done');
	expect(said.join('\n')).toMatch(/answered 404[\s\S]*\/e\/image_owed_end/);
	expect(app.marked()).toEqual([]);
	said.length = 0;
	await server.write();
	expect(ended().late).toBe(true);
	await server.built();
	expect(said).toEqual([]);
	expect(app.marked()).toEqual([]);
});

test("a rebuild that starts while the first build still goes on (another plugin's buildApp takes its time) says nothing untrue of it: an image that cannot be made fails that build, and no message says it had failed before", async () => {
	const { build, server } = await watched();
	app.names('gone.jpg');
	await server.start();
	expect(said).toHaveLength(1);
	expect(said[0]).toMatch(/answered 404[\s\S]*\/e\/image_owed_end/);
	expect(said[0]).not.toContain('build that failed');
	await expect(build.close()).rejects.toThrow('answered 404');
	expect(said).toHaveLength(1);
});

test('an end that could not make one remote image keeps the names of those it made, for every later rebuild', async () => {
	const { build, server } = await watched();
	app.names('gone.jpg');
	const id = app.names('cover.jpg');
	await expect(build.close()).rejects.toThrow('answered 404');
	for (let i = 0; i < 2; i++) {
		await server.built();
		expect(ended().renamed).toEqual({ [id]: await id_of(photo.file) });
	}
});

test('an app build started while another compiles takes no hook of it: each ends as its own', async () => {
	const first = app.build();
	await first.open();
	const server = app.bundle(false);
	await server.start();
	const next = app.build();
	await next.open();
	await server.write();
	await server.close();
	await next.close();
	expect(ends.ran).toEqual([]);
	await first.close();
	expect(ends.ran).toEqual(['end starts', 'end over']);
});

async function ended_well(build: AppBuild): Promise<void> {
	await build.open();
	await app.bundle(false).built();
	app.prerender();
	await build.close();
	expect(app.html()).toBe(UNMARKED);
}

test('an app build after one that failed its compile is as a first one', async () => {
	await app.build().open();
	const server = app.bundle(false);
	await server.start();
	await server.close(new Error('no compile'));
	await ended_well(app.build());
});

test("an app build after one that failed its prerender has a run of its own: it makes nothing the failed one noted, and no file the failed one's prerender still notes is made ahead", async () => {
	const first = app.build();
	await first.open();
	await app.bundle(false).built();
	const old = open_run();
	app.names('gone.jpg');
	const next = app.build();
	await next.open();
	expect(build_handoff()!.kind).toBe('served');
	await app.bundle(false).built();
	expect(open_run().minted).not.toBe(old.minted);
	expect(open_run().mark).not.toBe(old.mark);
	expect(await head_start(old.minted)).toBe(false);
	app.prerender();
	await next.close();
	expect(app.html()).toBe(UNMARKED);
});

test('an app build after one whose end failed is as a first one', async () => {
	const first = app.build();
	await first.open();
	await app.bundle(false).built();
	app.prerender();
	app.names('gone.jpg');
	await expect(first.close()).rejects.toThrow('answered 404');
	await ended_well(app.build());
});

test('an app build after one whose adapter, or a hook beside it, failed is as a first one', async () => {
	await ended_well(app.build());
	await ended_well(app.build());
});

async function worker(): Promise<Worker> {
	const started = new Worker('setInterval(() => {}, 1000)', { eval: true });
	await new Promise((resolve) => started.once('online', resolve));
	return started;
}

test("the first build's run is the one its config's resolve started, and its remote folder is where the plugin reads remote images", async () => {
	const held = open_run();
	const started = { ...held, remote: path.join(path.dirname(held.store), 'remote-images') };
	process.env[BUILD_ENV] = JSON.stringify(started);
	const build = app.build();
	await build.open();
	await app.bundle(false).start();
	expect(open_run()).toEqual(started);
	const resolve = handler(app.plugins.find((p) => p.name === '@ogygia/image:load')!.resolveId)!;
	const found = await resolve.call(
		{},
		remote_src('https://images.example.com/a.jpg'),
		undefined,
		{}
	);
	expect(found).toBe(photo.file);
	expect(photo.dir).toBe(started.remote);
});

test("a later build's run makes AVIF at the app's own effort", async () => {
	app = new App({ encoder: sharp({ effort: { avif: 5 } }) });
	delete process.env[BUILD_ENV];
	await app.resolved();
	await ended_well(app.build());
	await app.build().open();
	await app.bundle(false).start();
	expect(open_run().avif_effort).toBe(5);
});

test("a client bundle built before the server leg is written has no part in the leg's end", async () => {
	const server = await kit2(false);
	await app.bundle(false, 'client').built();
	expect(ends.ran).toEqual([]);
	await server.write();
	expect(app.html()).toBe(UNMARKED);
});

test('two watched app builds on one builder, one after the other: each rebuild ends late, as its own', async () => {
	const { build, server } = await watched();
	await build.close();
	const next = app.build();
	await next.open();
	const second = app.bundle(true);
	await second.built();
	app.prerender();
	await next.close();
	expect(app.html()).toBe(UNMARKED);
	await server.start();
	await second.start();
	await server.write();
	await second.write();
	expect(ended().late).toBe(true);
	expect(ends.ran.filter((ran) => ran === 'late end over')).toHaveLength(2);
});

test('an app build on a watched builder that has rebuilt is as a first one, and the older watcher still rebuilds', async () => {
	const { build, server } = await watched();
	await build.close();
	await server.built();
	await ended_well(app.build());
	await server.built();
	expect(ended().late).toBe(true);
});

test("an app build after a watched first build that failed is as a first one, and a rebuild of the failed one ends that one's pages only", async () => {
	const { server } = await watched();
	const old = open_run();
	await ended_well(app.build());
	ends.ran.length = 0;
	await server.built();
	expect(ends.ran).toEqual(['end starts', 'end over', 'end starts', 'late end over']);
	expect(fs.existsSync(path.dirname(old.minted))).toBe(false);
});

test('a tool that calls each app build hook with a context of its own ends the app build that started last, once', async () => {
	await app.build().open();
	await app.bundle(false).built();
	app.prerender();
	for (let i = 0; i < 2; i++) await app.build().close();
	expect(ends.ran).toEqual(['end starts', 'end over']);
	expect(app.html()).toBe(UNMARKED);
});

test('a leg whose compile failed (Vite closed its bundle) leaves the next server leg free to start', async () => {
	const failed = app.bundle(false);
	await failed.start();
	await failed.close();
	await failed.close();
	await app.bundle(false).built();
});

test('two app builds on one builder, one after the other, each end their own pages with a run of their own', async () => {
	const minted: string[] = [];
	for (let i = 0; i < 2; i++) {
		const build = app.build();
		await build.open();
		await app.bundle(false).built();
		minted.push(open_run().minted);
		app.prerender();
		await build.close();
		expect(app.html()).toBe(UNMARKED);
	}
	expect(new Set(minted).size).toBe(2);
});

test('a server leg built twice in one app build with no watch is no rebuild: one end, at the last buildApp, with every page unmarked', async () => {
	const build = app.build();
	await build.open();
	await app.bundle(false).built();
	await app.bundle(false).built();
	expect(ends.ran).toEqual([]);
	app.prerender();
	await build.close();
	expect(app.html()).toBe(UNMARKED);
	expect(ends.ran).toEqual(['end starts', 'end over']);
});

test("a watch rebuild that starts while the first build's end runs waits for it, then ends on a run of its own", async () => {
	const release = hold();
	const { build, server } = await watched();
	const closed = build.close();
	const started = server.start();
	expect(await state(started)).toBe('pending');
	release();
	await closed;
	await started;
	await server.write();
	expect(ends.ran).toEqual(['end starts', 'end over', 'end starts', 'late end over']);
	expect(app.html()).toBe(UNMARKED);
});

test("a watch rebuild that starts while the last rebuild's end runs ends on a run of its own, never on the one that is ending", async () => {
	const { build, server } = await watched();
	await build.close();
	await server.start();
	const release = hold();
	const written = server.write();
	await tick();
	const started = server.start();
	release();
	await written;
	await started;
	await server.write();
	expect(ends.ran.filter((ran) => ran === 'late end over')).toHaveLength(2);
});

test('a watch rebuild compiles with no live mark in the environment: an adapter that still runs (a slow one, an SPA fallback) renders none', async () => {
	const { build, server } = await watched();
	await build.close();
	for (let i = 0; i < 2; i++) {
		await server.start();
		expect(ended().written).not.toBe('');
		await server.write();
		expect(ended().late).toBe(true);
	}
});

for (const name of ['edge', 'client'])
	test(`an environment built after the end (${name}) starts no run: the adapter never runs with a live mark`, async () => {
		const build = app.build();
		await build.open();
		await app.bundle(false).built();
		await build.close();
		const bundle = app.bundle(false, name);
		await bundle.start();
		expect(ended().written).not.toBe('');
		await bundle.write();
		await bundle.close();
		expect(ended().written).not.toBe('');
	});

test("the app's config resolved again after the end (a tool the adapter starts) starts no run: the adapter never runs with a live mark", async () => {
	const build = app.build();
	await build.open();
	await app.bundle(false).built();
	await build.close();
	const env = process.env[BUILD_ENV];
	await app.resolved();
	expect(process.env[BUILD_ENV]).toBe(env);
});

test("a watched build's failed end fails this plugin's last buildApp, so the adapter never runs", async () => {
	const { build } = await watched();
	ends.held.push(() => Promise.reject(new Error('a file was not made')));
	await expect(build.close()).rejects.toThrow('a file was not made');
});

test('a watch rebuild that starts before the last buildApp (a slow hook between) runs the owed end first, and the last buildApp still passes', async () => {
	const { build, server } = await watched();
	await server.start();
	expect(app.html()).toBe(UNMARKED);
	await build.close();
	await server.write();
	expect(ends.ran).toEqual(['end starts', 'end over', 'end starts', 'late end over']);
});

test('an owed end a watch rebuild ran first and that failed fails the last buildApp too: the first build is not adapted without its images', async () => {
	const { build, server } = await watched();
	app.names('gone.jpg');
	await server.start();
	await server.write();
	await expect(build.close()).rejects.toThrow('answered 404');
});

test('a Kit 2 build (Vite builds the legs after the app build hooks) ends as its server leg is written, with the pages unmarked', async () => {
	const server = await kit2(false);
	await server.write();
	expect(app.html()).toBe(UNMARKED);
	await server.close();
	expect(ends.ran).toEqual(['end starts', 'end over']);
});

for (const name of ['ssr', 'client'])
	test(`an app build after one whose ${name} bundle never closed here (another plugin's closeBundle threw first) is as a first one`, async () => {
		await app.build().open();
		const failed = app.bundle(false, name);
		await failed.start();
		await failed.write();
		await ended_well(app.build());
	});

test("a vite.build() after one whose server bundle never closed here (another plugin's closeBundle threw first) ends its own pages", async () => {
	const failed = app.bundle(false);
	await failed.start();
	await failed.write();
	const next = app.bundle(false);
	await next.start();
	app.prerender();
	await next.write();
	expect(app.html()).toBe(UNMARKED);
});

test('an app build after one that failed keeps a worker of its own: it still makes its images, and the build after it runs', async () => {
	const failed = app.build();
	await failed.open();
	await app.bundle(false).start();
	const next = app.build();
	await next.open();
	const kept = await worker();
	try {
		await app.bundle(false).built();
		app.prerender();
		await next.close();
		expect(app.html()).toBe(UNMARKED);
		await ended_well(app.build());
	} finally {
		await kept.terminate();
	}
});

test('a worker a failed app build keeps (a pool) holds up no build after it', async () => {
	const failed = app.build();
	await failed.open();
	const kept = await worker();
	try {
		await app.bundle(false, 'client').start();
		await ended_well(app.build());
	} finally {
		await kept.terminate();
	}
});

test('an app build on a watched builder that failed to compile and rebuilt is as a first one', async () => {
	await app.build().open();
	const server = app.bundle(true);
	await server.start();
	await server.built();
	await ended_well(app.build());
});

const OTHER = '<img src="//0123456789abcdef.ogygia.invalid/_app/immutable/og/x.webp">';

function write_other(): void {
	const at = path.join(app.prerendered, 'pages/other.html');
	fs.mkdirSync(path.dirname(at), { recursive: true });
	fs.writeFileSync(at, OTHER);
}

test("a late rebuild deletes no page of another build that has prerendered it and not ended: that build's mark is not its own", async () => {
	const { build, server } = await watched();
	await build.close();
	write_other();
	await server.built();
	expect(app.html('pages/other.html')).toBe(OTHER);
});

test("an end that fails deletes its own marked pages and no page of another build's", async () => {
	const { build } = await watched();
	write_other();
	app.names('gone.jpg');
	await expect(build.close()).rejects.toThrow('answered 404');
	expect(fs.existsSync(path.join(app.prerendered, 'pages/index.html'))).toBe(false);
	expect(app.html('pages/other.html')).toBe(OTHER);
});

test('a page that quotes a mark (16 hex digits before the host) is published as it is, by an end and by a late one', async () => {
	const { build, server } = await watched();
	write_other();
	await build.close();
	expect(app.html('pages/other.html')).toBe(OTHER);
	await server.built();
	expect(app.html('pages/other.html')).toBe(OTHER);
});

for (const linked of ['a folder', 'a file', 'the prerendered folder itself'])
	test(`an end that fails deletes no marked file through a link (${linked}): what it leads to is not this build's output`, async () => {
		const { build } = await watched();
		const { mark } = open_run();
		const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'og-image-elsewhere-'));
		const kept = path.join(elsewhere, 'kept.html');
		const text = `<img src="${mark}/_app/immutable/og/x.webp">`;
		fs.writeFileSync(kept, text);
		const pages = path.join(app.prerendered, 'pages');
		if (linked === 'a folder') fs.symlinkSync(elsewhere, path.join(pages, 'linked'));
		else if (linked === 'a file') fs.symlinkSync(kept, path.join(pages, 'linked.html'));
		else {
			fs.renameSync(app.prerendered, `${app.prerendered}-was`);
			fs.symlinkSync(elsewhere, app.prerendered);
		}
		app.names('gone.jpg');
		await expect(build.close()).rejects.toThrow('answered 404');
		expect(fs.readFileSync(kept, 'utf8')).toBe(text);
		if (linked === 'a file')
			expect(fs.lstatSync(path.join(pages, 'linked.html')).isSymbolicLink()).toBe(true);
		remove_dir(elsewhere);
	});

test('a Kit 2 watch rebuild (Vite watches the legs) gets a run and a mark of its own, and unmarks what it prerendered', async () => {
	const build = app.build();
	await build.open();
	await build.close();
	const server = app.bundle(true);
	const marks: string[] = [];
	for (let i = 0; i < 2; i++) {
		await server.start();
		marks.push(open_run().mark);
		app.prerender();
		await server.write();
		expect(app.html()).toBe(UNMARKED);
	}
	expect(new Set(marks).size).toBe(2);
	expect(marks).not.toContain('');
});
