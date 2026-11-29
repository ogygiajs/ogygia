// The build's end through the plugin's own hooks, in the orders Kit and Vite call them, on real
// handoffs and a real output folder with prerendered pages in it: failed builds and the rebuilds
// after them, and builds that would overlap.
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
import { note_built } from '../src/store.ts';
import type * as BuildFiles from '../src/vite/build-files.ts';
import { image, sharp, type ImagePluginOptions } from '../src/vite/index.ts';
import { remote_src } from '../src/vite/remote.ts';
import { app_with_sharp, id_of, make_images } from './fixtures.ts';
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
 *  them: every hook of one bundle reads one plugin list. */
class Bundle {
	readonly #plugins: Plugin[];
	readonly #ctx: object;
	readonly #dir: string;

	constructor(plugins: readonly Plugin[], name: string, dir: string, watch: boolean) {
		this.#dir = dir;
		this.#ctx = {
			meta: { watchMode: watch },
			environment: { name, config: { build: { outDir: dir } } },
			getFileName: (ref: string) => ref
		};
		let raw = { plugins: [...plugins] };
		for (const plugin of plugins)
			raw = (handler(plugin.options)?.call(this.#ctx, raw) as typeof raw | null | undefined) ?? raw;
		this.#plugins = raw.plugins;
	}

	async #run(name: 'buildStart' | 'writeBundle' | 'closeBundle', ...args: unknown[]) {
		for (const plugin of this.#plugins)
			await handler(plugin[name as keyof Plugin])?.call(this.#ctx, ...args);
	}

	start = (): Promise<void> => this.#run('buildStart', {});

	write = (): Promise<void> => this.#run('writeBundle', { dir: this.#dir }, {});

	/** Vite closes a bundle however it ended; under watch, at the end of each build. */
	close = (): Promise<void> => this.#run('closeBundle');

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

	async #run(order: string, late: boolean): Promise<void> {
		for (const plugin of this.#plugins)
			if (order_of(plugin.buildApp) === order && (plugin.enforce === 'post') === late)
				await handler(plugin.buildApp)?.call(this.#ctx, {});
	}

	open = (): Promise<void> => this.#run('pre', false);
	/** The last hook before the adapter's. */
	close = (): Promise<void> => this.#run('post', false);
	/** The hooks after the adapter's. */
	over = (): Promise<void> => this.#run('post', true);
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
const RUNNING = /\/e\/image_build_running/;
const ENDED = /\/e\/image_build_ended/;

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
	vi.spyOn(console, 'error').mockImplementation((m: unknown) => void said.push(String(m)));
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

test("on Kit 2, a server leg whose end fails leaves no marked output: Vite closes the bundle all the same, and Kit's closeBundle adapts", async () => {
	const build = app.build();
	await build.open();
	await build.close();
	const server = app.bundle(false);
	await server.start();
	app.prerender();
	app.names('gone.jpg');
	await expect(server.write()).rejects.toThrow('answered 404');
	await server.close();
	expect(app.marked()).toEqual([]);
	expect(build_handoff()!.kind).toBe('ended');
});

test("on Kit 2, a server leg whose end never came (another plugin's writeBundle failed first) leaves no marked output and no live mark: Kit's closeBundle adapts all the same", async () => {
	const server = app.bundle(false);
	await server.start();
	app.prerender();
	app.prerender('data/a.json');
	await server.close();
	expect(app.marked()).toEqual([]);
	expect(ended().written).toBe(path.join(app.output, 'client/_app'));
});

test('closing a server leg whose end is owed, or ran, changes no page and no run', async () => {
	const build = app.build();
	await build.open();
	const server = app.bundle(false);
	await server.start();
	await server.write();
	const env = process.env[BUILD_ENV];
	app.prerender();
	const html = app.html();
	await server.close();
	expect(app.html()).toBe(html);
	expect(process.env[BUILD_ENV]).toBe(env);
	await build.close();
	expect(app.html()).toBe(UNMARKED);
});

test("closing a leg that failed ends only its own run: another's, open now, keeps its notes and its mark", async () => {
	const server = app.bundle(false);
	await server.start();
	const own = open_run();
	process.env[BUILD_ENV] = JSON.stringify({ ...own, minted: `${own.minted}.other` });
	const env = process.env[BUILD_ENV];
	await server.close();
	expect(process.env[BUILD_ENV]).toBe(env);
	process.env[BUILD_ENV] = JSON.stringify(own);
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
	expect(said.join('\n')).toContain('answered 404');
	expect(app.marked()).toEqual([]);
	said.length = 0;
	await server.write();
	expect(ended().late).toBe(true);
	await server.built();
	expect(said).toEqual([]);
	expect(app.marked()).toEqual([]);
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

test('another build that wrote a marked page to this output after its own start is refused out loud, never adapted', async () => {
	const build = app.build();
	await build.open();
	await app.bundle(false).built();
	app.prerender();
	fs.writeFileSync(
		path.join(app.prerendered, 'pages/other.html'),
		'<img src="//0123456789abcdef.ogygia.invalid/_app/immutable/og/x.webp">'
	);
	await expect(build.close()).rejects.toThrow(/other\.html[\s\S]*\/e\/image_mark_left/);
	expect(app.marked()).toEqual([]);
});

test('a page that only writes about a mark (no 16 hex digits before the host) is published as it is', async () => {
	const build = app.build();
	await build.open();
	await app.bundle(false).built();
	app.prerender();
	const text = 'the mark (//<random>.ogygia.invalid), and g123456789abcdef.ogygia.invalid';
	fs.writeFileSync(path.join(app.prerendered, 'pages/docs.html'), text);
	await build.close();
	expect(app.html('pages/docs.html')).toBe(text);
});

test("a page another build's prerender left marked is gone before a late rebuild's own prerender, so its adapter cannot copy it", async () => {
	const { build, server } = await watched();
	await build.close();
	await build.over();
	fs.writeFileSync(
		path.join(app.prerendered, 'pages/other.html'),
		'<img src="//0123456789abcdef.ogygia.invalid/_app/immutable/og/x.webp">'
	);
	await server.built();
	expect(app.marked()).toEqual([]);
	expect(app.html()).toBe(UNMARKED);
});

test('a page that lands marked after a rebuild ran the owed end fails the last buildApp, so no adapter sees it', async () => {
	const build = app.build();
	await build.open();
	const server = app.bundle(true);
	await server.built();
	const slow = app.prerenderer();
	await server.start();
	slow();
	await expect(build.close()).rejects.toThrow(/\/e\/image_mark_left/);
});

test("an app build started while another's prerender runs is refused at its start, and the first ends its own pages and passes", async () => {
	const first = app.build();
	await first.open();
	await app.bundle(false).built();
	const env = process.env[BUILD_ENV];
	const prerender = app.prerenderer();
	const running = await worker();
	const opened = await state(app.build().open());
	const left = process.env[BUILD_ENV];
	await running.terminate();
	expect(opened).toMatch(RUNNING);
	expect(left).toBe(env);
	prerender();
	await first.close();
	expect(app.html()).toBe(UNMARKED);
});

test("an app build started while another compiles is refused at its start, and changes nothing of the other's", async () => {
	const first = app.build();
	await first.open();
	const server = app.bundle(false);
	await server.start();
	await expect(app.build().open()).rejects.toThrow(RUNNING);
	await server.write();
	await server.close();
	app.prerender();
	await first.close();
	expect(app.html()).toBe(UNMARKED);
});

test("an app build started while another's adapter runs is refused: that adapter reads the folder the new one would write marked pages to", async () => {
	const first = app.build();
	await first.open();
	await app.bundle(false).built();
	app.prerender();
	await first.close();
	await expect(app.build().open()).rejects.toThrow(RUNNING);
	await first.over();
	const next = app.build();
	await next.open();
	await app.bundle(false).built();
	app.prerender();
	await next.close();
	expect(app.html()).toBe(UNMARKED);
});

test("an app build started while another's end runs is refused", async () => {
	const release = hold();
	const first = app.build();
	await first.open();
	await app.bundle(false).built();
	const closed = first.close();
	await tick();
	await expect(app.build().open()).rejects.toThrow(RUNNING);
	release();
	await closed;
});

test('an app build started while a client bundle of another is open is refused, and allowed once it closed', async () => {
	const first = app.build();
	await first.open();
	await app.bundle(false).built();
	const client = app.bundle(false, 'client');
	await client.start();
	await expect(app.build().open()).rejects.toThrow(RUNNING);
	await client.write();
	await client.close();
	await app.build().open();
});

async function ended_well(build: AppBuild): Promise<void> {
	await build.open();
	await app.bundle(false).built();
	app.prerender();
	await build.close();
	expect(app.html()).toBe(UNMARKED);
	await build.over();
}

test("an app build after one that failed its compile is as a first one: the failed one's hooks and leg are refused", async () => {
	const first = app.build();
	await first.open();
	const server = app.bundle(false);
	await server.start();
	await server.close();
	const next = app.build();
	await next.open();
	await expect(first.close()).rejects.toThrow(ENDED);
	await expect(first.over()).rejects.toThrow(ENDED);
	await expect(server.start()).rejects.toThrow(ENDED);
	await app.bundle(false).built();
	app.prerender();
	await next.close();
	expect(app.html()).toBe(UNMARKED);
});

test("an app build after one that failed its prerender has a run of its own: it makes nothing the failed one noted, and the failed one's hooks end nothing", async () => {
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
	await expect(first.close()).rejects.toThrow(ENDED);
	expect(ends.ran).toEqual([]);
	app.prerender();
	await next.close();
	expect(app.html()).toBe(UNMARKED);
	remove_dir(path.dirname(old.minted));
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

test('an app build after one whose adapter failed is refused: as far as any hook tells, that adapter still runs', async () => {
	const first = app.build();
	await first.open();
	await app.bundle(false).built();
	app.prerender();
	await first.close();
	await expect(app.build().open()).rejects.toThrow(RUNNING);
});

async function worker(): Promise<Worker> {
	const started = new Worker('setInterval(() => {}, 1000)', { eval: true });
	await new Promise((resolve) => started.once('online', resolve));
	return started;
}

test('an app build started while a worker of another runs (its prerender) is refused, and allowed once that worker is gone', async () => {
	const first = app.build();
	await first.open();
	await app.bundle(false).built();
	const prerender = await worker();
	try {
		await expect(app.build().open()).rejects.toThrow(RUNNING);
	} finally {
		await prerender.terminate();
	}
	await ended_well(app.build());
});

for (const watch of [false, true])
	test(`an app build${watch ? ' under watch' : ''} that replaced one stopped short does not end, nor adapt, while a worker of that one still runs: it could write a marked page after the end`, async () => {
		const first = app.build();
		await first.open();
		await app.bundle(false).built();
		const next = app.build();
		await next.open();
		const old = await worker();
		try {
			const server = app.bundle(watch);
			await server.built();
			app.prerender();
			await expect(next.close()).rejects.toThrow(RUNNING);
			expect(ends.ran).toEqual([]);
		} finally {
			await old.terminate();
		}
		await ended_well(app.build());
	});

test('a worker a tool keeps (one no failed build started) holds up no build', async () => {
	const kept = await worker();
	try {
		await ended_well(app.build());
		const first = app.build();
		await first.open();
		await app.bundle(false).built();
		await ended_well(app.build());
	} finally {
		await kept.terminate();
	}
});

test('a worker a build keeps holds up no build after it, when that build replaced one that failed too', async () => {
	await app.build().open();
	const next = app.build();
	await next.open();
	await app.bundle(false).built();
	const kept = await worker();
	try {
		await expect(next.close()).rejects.toThrow(RUNNING);
	} finally {
		await kept.terminate();
	}
	const last = app.build();
	await last.open();
	await app.bundle(false).built();
	await last.close();
	const adapting = await worker();
	try {
		await last.over();
		await ended_well(app.build());
	} finally {
		await adapting.terminate();
	}
});

test("the first build's run is the one its config's resolve started, and its remote folder is where the plugin reads remote images", async () => {
	const started = { ...open_run(), remote: path.join(app.root, 'remote-images') };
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

test('the dev server has no bundle hooks', async () => {
	const plugin = image().find((p) => p.name === '@ogygia/image:load')!;
	const raw = { plugins: [plugin] };
	const ctx = { meta: { watchMode: false }, environment: { name: 'ssr' } };
	expect(handler(plugin.options)!.call(ctx, raw)).toBe(null);
	delete process.env[BUILD_ENV];
	await handler(plugin.configResolved)!.call({}, {
		root: app.root,
		command: 'serve',
		build: { outDir: 'build' },
		define: { __SVELTEKIT_APP_DIR__: '"_app"' }
	} as unknown as ResolvedConfig);
	expect(handler(plugin.options)!.call(ctx, raw)).toBe(null);
});

test('a worker one build keeps holds up no build after it, once that one is over', async () => {
	const build = app.build();
	await build.open();
	await app.bundle(false).built();
	const kept = await worker();
	try {
		await build.close();
		await build.over();
		await ended_well(app.build());
	} finally {
		await kept.terminate();
	}
});

test('two watched app builds on one builder, one after the other, both stand: each rebuild ends late, and an older one waits out no newer build but is refused while it runs', async () => {
	const { build, server } = await watched();
	await build.close();
	await build.over();
	const next = app.build();
	await next.open();
	const second = app.bundle(true);
	await second.built();
	await expect(server.start()).rejects.toThrow(RUNNING);
	app.prerender();
	await next.close();
	await expect(server.start()).rejects.toThrow(RUNNING);
	await next.over();
	expect(app.html()).toBe(UNMARKED);
	await server.start();
	await second.start();
	await server.write();
	await second.write();
	expect(ended().late).toBe(true);
	expect(ends.ran.filter((ran) => ran === 'late end over')).toHaveLength(2);
});

test('an app build started while a watched one has rebuilt is refused: nothing tells whether that rebuild still adapts', async () => {
	const { build, server } = await watched();
	await build.close();
	await build.over();
	await server.built();
	await expect(app.build().open()).rejects.toThrow(RUNNING);
	await server.built();
	expect(ended().late).toBe(true);
});

test('an app build after a watched first build that failed and did not rebuild is as a first one, and the failed one never rebuilds', async () => {
	const { server } = await watched();
	const old = open_run();
	const next = app.build();
	await ended_well(next);
	await expect(server.start()).rejects.toThrow(ENDED);
	remove_dir(path.dirname(old.minted));
});

test('on Kit 2, two watched app builds on one builder never mark pages at once', async () => {
	const servers: Bundle[] = [];
	for (let i = 0; i < 2; i++) {
		const build = app.build();
		await build.open();
		await build.close();
		await build.over();
		const server = app.bundle(true);
		await server.start();
		app.prerender();
		await server.write();
		await server.close();
		servers.push(server);
	}
	const [one, two] = servers as [Bundle, Bundle];
	await one.start();
	await expect(two.start()).rejects.toThrow(RUNNING);
	await expect(app.build().open()).rejects.toThrow(RUNNING);
	app.prerender();
	await one.write();
	await one.close();
	expect(app.html()).toBe(UNMARKED);
	await two.built();
});

test("an app build's last hook called for another app build (its own first hook never ran here) is refused, and ends nothing", async () => {
	const first = app.build();
	await first.open();
	await app.bundle(false).built();
	app.prerender();
	await expect(app.build().close()).rejects.toThrow(ENDED);
	await expect(app.build().over()).rejects.toThrow(ENDED);
	expect(ends.ran).toEqual([]);
	await first.close();
	expect(app.html()).toBe(UNMARKED);
});

test('a server leg that starts while another of this plugin is open is refused, and the open one ends its own pages', async () => {
	const first = app.bundle(false);
	await first.start();
	const second = app.bundle(false);
	await expect(second.start()).rejects.toThrow(RUNNING);
	await second.close();
	app.prerender();
	await first.write();
	expect(app.html()).toBe(UNMARKED);
	await first.close();
	await app.bundle(false).built();
});

test("a second watcher's server leg is refused, so it can never take the first's build for its own rebuild", async () => {
	const build = app.build();
	await build.open();
	const server = app.bundle(true);
	await server.built();
	const prerender = app.prerenderer();
	await expect(app.bundle(true).start()).rejects.toThrow(RUNNING);
	prerender();
	await build.close();
	expect(app.html()).toBe(UNMARKED);
});

test("a server leg made for an app build that is over never runs in a newer one's", async () => {
	const first = app.build();
	await first.open();
	const old = app.bundle(false);
	await first.close();
	await first.over();
	const second = app.build();
	await second.open();
	await expect(old.start()).rejects.toThrow(ENDED);
	await app.bundle(false).built();
	await expect(old.write()).rejects.toThrow(ENDED);
	app.prerender();
	await second.close();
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
		await build.over();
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

test('a server leg written that never started owes an end no build holds: it fails with a code, never in silence', async () => {
	expect(await state(app.bundle(false).write())).toMatch(ENDED);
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
	const build = app.build();
	await build.open();
	await build.close();
	await build.over();
	const server = app.bundle(false);
	await server.start();
	app.prerender();
	await server.write();
	expect(app.html()).toBe(UNMARKED);
	await expect(app.build().open()).rejects.toThrow(RUNNING);
	await server.close();
	await app.build().open();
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

test("a server leg that closes with no end deletes no page of another build's", async () => {
	const server = app.bundle(false);
	await server.start();
	write_other();
	await server.close();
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
	await build.over();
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
