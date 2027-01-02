/**
 * THE BUILD'S FILES. Pages ask for image files and the endpoint makes them; the files a page served
 * with no server needs are made by the build itself, all in one place: the server build's end, after
 * Kit's prerender and before the adapter. Two kinds, one store (../store.ts, in the build cache, so a
 * CI run that keeps the cache makes nothing twice), one name (../recipe.ts `built_file`: the recipe,
 * whose id names its source by content, so the same file in every build with no key):
 *
 * - WARMED: `import.meta.og.image(src, { warm: 'cover' })` asks for the `cover` preset's files, for a
 *   page rendered on a live server. Every source the server build read with `warm` is listed.
 * - PRERENDERED: every file a prerendered page names. The server realm notes each recipe on disk
 *   (Kit's prerender runs in a worker) and tells the build, which starts it at once, and names it
 *   with the build's mark in front (Kit's crawler does not follow it: it would 404 a file under the
 *   app folder that is not there yet). A `remoteImage()` source is fetched here, under
 *   `image({ remote })` (./remote.ts), and its files are named by the bytes it got, not by its
 *   URL: every prerendered page's name of them is rewritten to that, so a URL whose bytes change
 *   gets new file names, never an old file kept forever under a new picture. A card that shows a
 *   remote image is named the same way, by the bytes it got (../card.ts `card_shown_id`); the URLs
 *   it read are kept in the store, so a warm build fetches them again and draws nothing when their
 *   bytes name a file it has.
 *
 * One build makes each file once: every make, the prerender's head start and the build's end alike,
 * runs in the build's own thread as one flight per file, a few at once.
 *
 * Each file is written to the client output, under `<appDir>/immutable/og/`, which every adapter
 * serves as a file kept forever; then the mark is removed from every prerendered file, so its URLs
 * name those files, and a URL the page made absolute (`new URL(src, page.url)`: an `og:image`, a
 * feed) names them at Kit's prerender origin, which the server realm noted. One that cannot be made
 * fails the build (`image_unsettled`); a mark the page changed another way (escaped, encoded), or
 * made absolute with Kit's default origin, or in a prerendered redirect's location, does too
 * (`image_mark_left`).
 *
 * @packageDocumentation
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BuildCache } from '@ogygia/compiler';
import { BroadcastChannel } from 'node:worker_threads';
import {
	clock,
	flights,
	queue,
	random,
	scope,
	STALE,
	type Place,
	type Queue,
	type Scope
} from '@ogygia/machine';
import { card_shown_id } from '../card.ts';
import { DEFAULT_AVIF_EFFORT, type RenderConfig } from '../config.ts';
import type { ImageDescriptor } from '../descriptor.ts';
import { lay_out, preset_request } from '../layout.ts';
import { OgygiaError, warn } from '../messages.ts';
import { pixels } from './encoder.ts';
import {
	BUILT_DIR,
	built_file,
	built_url,
	card_of_tail,
	parse_recipe,
	recipe_file,
	remote_of_tail,
	type ParsedRecipe,
	type Recipe
} from '../recipe.ts';
import {
	build_handoff,
	leave_handoff,
	type BuildHandoff,
	type EndedRun,
	type OpenRun,
	type Served
} from '../handoff.ts';
import { entry_for } from '../remote-hosts.ts';
import { source_id } from '../source-id.ts';
import {
	built_channel,
	FileStore,
	make_own_temp_root,
	open_build_store,
	origin_of,
	ours,
	own_temp_root,
	owned,
	run_ours,
	RUNS_DIR,
	vouch
} from '../store.ts';

const PARALLEL = Math.max(1, Math.min(8, os.availableParallelism()));

const DAY_MS = 24 * 3600 * 1000;

function remove_old_runs(runs: string): void {
	const now = clock.wall();
	let names: string[];
	try {
		names = fs.readdirSync(runs);
		// oxlint-disable-next-line ogygia/no-silent-failures -- no runs folder yet: nothing was left
	} catch {
		return;
	}
	for (const name of names) {
		const run = path.join(runs, name);
		try {
			if (now - fs.statSync(run).mtimeMs > DAY_MS) fs.rmSync(run, { recursive: true, force: true });
			// oxlint-disable-next-line ogygia/no-silent-failures -- a run that could not be removed is tried again by the next build
		} catch {}
	}
}

function temp_prefix(): string {
	return `og-img-${process.pid}-`;
}

function cache_dir(): string {
	const dir =
		new BuildCache('image').dir() ?? fs.mkdtempSync(path.join(os.tmpdir(), temp_prefix()));
	vouch(dir);
	return dir;
}

function cache_runs(): string | null {
	const own = new BuildCache('image').dir();
	return own === null ? null : path.join(own, RUNS_DIR);
}

function own_temp_runs(make: boolean): string | null {
	const root = make ? make_own_temp_root() : own_temp_root();
	try {
		return owned(root) ? path.join(root, RUNS_DIR) : null;
		// oxlint-disable-next-line ogygia/no-silent-failures -- a folder that is not there or cannot be read is not this user's alone: no run goes in it, and none in it is deleted
	} catch {
		return null;
	}
}

function real_parent(at: string): string {
	return path.join(fs.realpathSync(path.dirname(at)), path.basename(at));
}

class RunsFolders {
	static #opened: { runs: string; root: string | null } | null = null;

	static home(cache: string): string {
		const cached = cache_runs();
		const temp = cached === null ? own_temp_runs(true) : null;
		const runs = cached ?? temp ?? path.join(cache, RUNS_DIR);
		const root = cached === null ? path.dirname(runs) : null;
		RunsFolders.#opened = { runs: real_parent(runs), root };
		return runs;
	}

	static trusts(runs: string): boolean {
		const now = [cache_runs(), own_temp_runs(false)].filter((at) => at !== null);
		return now.map(real_parent).includes(runs) || RunsFolders.#remembers(runs);
	}

	static #remembers(runs: string): boolean {
		const opened = RunsFolders.#opened;
		if (opened?.runs !== runs) return false;
		try {
			return opened.root === null || owned(opened.root);
			// oxlint-disable-next-line ogygia/no-silent-failures -- a temporary folder that is gone or cannot be read is not this user's alone: no run in it is deleted
		} catch {
			return false;
		}
	}
}

function holds(dir: string, at: string): boolean {
	const rel = path.relative(dir, at);
	return rel === '' || (rel.split(path.sep)[0] !== '..' && !path.isAbsolute(rel));
}

function run_folder(minted: string, root: string): string | null {
	if (!path.isAbsolute(minted) || path.normalize(minted) !== minted)
		throw new Error('it is not an absolute, normal path');
	const dir = path.dirname(minted);
	const stat = fs.lstatSync(dir, { throwIfNoEntry: false });
	if (stat === undefined) return null;
	if (!stat.isDirectory()) throw new Error('it is not a folder');
	const named = path.dirname(dir);
	if (fs.lstatSync(named).isSymbolicLink())
		throw new Error('the runs folder it is in is named through a link');
	const runs = real_parent(named);
	if (!RunsFolders.trusts(runs))
		throw new Error("it is not right under the image cache's runs folder, or this user's own");
	const run = path.join(runs, path.basename(dir));
	if (fs.lstatSync(runs).isSymbolicLink() || !fs.lstatSync(run).isDirectory())
		throw new Error('its runs folder is a link, or it is not a folder in it');
	const kept = [process.cwd(), root].filter((at) => path.isAbsolute(at) && fs.existsSync(at));
	if (kept.some((at) => holds(run, fs.realpathSync(at))))
		throw new Error('it holds the working folder or the app');
	return run;
}

function remove_run({ minted, root }: OpenRun): void {
	try {
		const folder = run_folder(minted, root);
		if (folder !== null) fs.rmSync(folder, { recursive: true, force: true });
	} catch (error) {
		warn('image_run_kept', { folder: path.dirname(minted), reason: (error as Error).message });
	}
}

function new_run(cache: string, id: string): string {
	const runs = RunsFolders.home(cache);
	remove_old_runs(runs);
	const run = path.join(runs, id);
	fs.mkdirSync(run, { recursive: true });
	return path.join(run, 'minted.txt');
}

async function served(cache: string, root: string, avif_effort: number): Promise<Served> {
	const { VIPS_VERSION } = await pixels();
	return {
		kind: 'served',
		store: open_build_store(path.join(cache, 'files'), VIPS_VERSION, avif_effort),
		root,
		avif_effort,
		remote: path.join(cache, 'remote')
	};
}

async function opened(cache: string, root: string, avif_effort: number): Promise<OpenRun> {
	const handed = await served(cache, root, avif_effort);
	const id = random.uuid();
	const mark = `//${id.replaceAll('-', '').slice(0, 16)}.ogygia.invalid`;
	return { ...handed, kind: 'open', minted: new_run(cache, id), mark };
}

function vouch_cache(): void {
	const cached = new BuildCache('image').dir();
	if (cached !== null) vouch(cached);
}

async function own_folders<T extends BuildHandoff>(held: T): Promise<T> {
	vouch_cache();
	const refused = (['store', 'remote'] as const).filter((kind) => !ours(held[kind]));
	if (refused.length === 0) return held;
	for (const kind of refused) warn('image_folder_refused', { folder: held[kind], kind });
	const own = await served(cache_dir(), held.root, held.avif_effort);
	const at: T = {
		...held,
		store: refused.includes('store') ? own.store : held.store,
		remote: refused.includes('remote') ? own.remote : held.remote
	};
	leave_handoff(at);
	return at;
}

function own_notes(held: BuildHandoff | null): BuildHandoff | null {
	if (held?.kind !== 'open') return held;
	vouch_cache();
	if (run_ours(held.minted)) return held;
	warn('image_run_refused', { file: held.minted });
	const { store, root, avif_effort, remote } = held;
	const at: Served = { kind: 'served', store, root, avif_effort, remote };
	leave_handoff(at);
	return at;
}

function live_run(held: BuildHandoff | null): OpenRun | null {
	return held?.kind === 'open' && fs.existsSync(path.dirname(held.minted)) ? held : null;
}

function rooted<T extends BuildHandoff>(held: T, root: string): T {
	if (held.root === root) return held;
	const at = { ...held, root };
	leave_handoff(at);
	return at;
}

/**
 * The handoff of this process's build or dev server, in the environment of the process and every
 * worker it starts: the store's folder and, for a build, the notes file of its prerender and its
 * mark (a random host: no page names it by chance). A build keeps the one it started until its end
 * (Kit and its plugins resolve the config more than once in one build), and the ended one after:
 * only a server leg's start ({@link start_run}) starts another, so what runs after the end (an
 * adapter) finds no live mark. A dev server or a preview takes any there is, or starts one with no
 * notes.
 */
export async function handoff_for(
	build: boolean,
	root: string = process.cwd(),
	avif_effort: number = DEFAULT_AVIF_EFFORT
): Promise<BuildHandoff> {
	const held = own_notes(build_handoff());
	const ended = held?.kind === 'ended' && (held.late || held.root === root);
	if (held && (!build || ended || live_run(held))) return rooted(await own_folders(held), root);
	const started = await (build ? opened : served)(cache_dir(), root, avif_effort);
	leave_handoff(started);
	return started;
}

/**
 * The run of a server leg that starts: the one the config's resolve started, or a new one. `output`
 * is Kit's build output: this thread starts each file the prerender notes as the note comes, from the
 * original in that output (one thread makes the build's files; Kit's workers resolve the config too,
 * and start none).
 */
export async function start_run(
	root: string,
	output: string,
	avif_effort: number = DEFAULT_AVIF_EFFORT
): Promise<OpenRun> {
	const live = live_run(own_notes(build_handoff()));
	const run = live
		? rooted(await own_folders(live), root)
		: await opened(cache_dir(), root, avif_effort);
	if (!live) leave_handoff(run);
	BuildMakes.of(run, output);
	return run;
}

/** A build that failed is over: its `run` makes no more files ahead, and the environment, if it holds
 *  that run, holds none, so the next server leg starts one of its own. */
export function drop_run(run: OpenRun): void {
	BuildMakes.close(run);
	const held = build_handoff();
	if (held?.kind !== 'open' || held.minted !== run.minted) return;
	const { store, root, avif_effort, remote } = held;
	leave_handoff({ kind: 'served', store, root, avif_effort, remote });
}

/** The run of a server leg whose end is late (a Kit 3 watch rebuild), from the handoff its plugin
 *  holds, in no environment and with no folder: its prerender comes after its end, so nothing notes a
 *  file or needs a mark before, and an adapter that still runs keeps the handoff the last end left. */
export function late_run({ store, root, avif_effort, remote }: BuildHandoff): OpenRun {
	const cache = new BuildCache('image').dir() ?? os.tmpdir();
	const minted = path.join(cache, RUNS_DIR, random.uuid(), 'minted.txt');
	return { kind: 'open', store, root, avif_effort, remote, minted, mark: '' };
}

/** One source a module warmed: its descriptor (no `src`: a built file is named by its recipe), its
 *  original file and the presets it was warmed with. */
export interface WarmSource {
	file: string;
	desc: Omit<ImageDescriptor, 'src'>;
	/** Each twin's original file, by its source id. */
	originals: Readonly<Record<string, string>>;
	presets: string[];
}

interface Turn {
	run: () => Promise<void>;
	gone: () => void;
}

function line_of(name: string, owner: Scope): Queue<Turn> {
	return queue<Turn>({
		name,
		max: PARALLEL,
		owner,
		start: (turn: Turn, place: Place) => {
			// oxlint-disable-next-line ogygia/no-silent-failures -- run() settles its caller's promise with the failure and never rejects itself
			void turn.run().finally(() => place.release());
		},
		stale: (turn: Turn) => turn.gone()
	});
}

function in_turn<T>(line: Queue<Turn>, work: () => Promise<T>): Promise<T> {
	return new Promise<T>((resolve, reject) => {
		line.push({
			run: () => work().then(resolve, reject),
			gone: () => reject(new Error('the build ended before its turn came'))
		});
	});
}

function noted_original(output: string, recipe: ParsedRecipe): Uint8Array {
	for (const side of ['client', 'server']) {
		const file = path.join(output, side, ...recipe.tail.split('/'));
		if (fs.existsSync(file)) return fs.readFileSync(file);
	}
	throw new Error(`its original ${recipe.tail} is not in the build output`);
}

interface Ask {
	key: string;
	recipe: Omit<Recipe, 'src'>;
	original: () => Uint8Array | Promise<Uint8Array>;
}

const SHOWN = '.shown';

class BuildMakes {
	static #open = new Map<string, BuildMakes>();

	readonly #minted: string;
	readonly #store: FileStore;
	readonly #avif_effort: number;
	readonly #scope: Scope = scope();
	readonly #encodes: Queue<Turn> = line_of('image build encodes', this.#scope);
	readonly #writes: Queue<Turn> = line_of('image build writes', this.#scope);
	readonly #makes = flights.keyed<Ask>()<'key', 'recipe' | 'original', Promise<Uint8Array>>({
		name: 'image build files',
		key: ['key'],
		ignore: {
			recipe: 'the key is the recipe',
			original: 'the key names the source by content, and a make checks the original against it'
		},
		keep: 0,
		run: ({ key, recipe, original }: Ask): Promise<Uint8Array> =>
			in_turn(this.#encodes, () => made(this.#store, key, recipe, original, this.#avif_effort))
	});

	private constructor(handoff: OpenRun, output: string) {
		this.#minted = handoff.minted;
		this.#store = FileStore.shared(handoff.store);
		this.#avif_effort = handoff.avif_effort;
		const channel = new BroadcastChannel(built_channel(handoff.minted));
		channel.unref();
		channel.onmessage = (event: unknown) => {
			const recipe = parse_recipe(String((event as MessageEvent).data));
			if (
				recipe === null ||
				remote_of_tail(recipe.tail) !== null ||
				card_of_tail(recipe.tail) !== null
			)
				return;
			// oxlint-disable-next-line ogygia/no-silent-failures -- a head start only: the build's end asks for the file again and fails out loud
			void this.make(recipe, () => noted_original(output, recipe)).catch(() => {});
		};
		this.#scope.defer(() => channel.close());
	}

	static of(handoff: OpenRun, output: string): BuildMakes {
		let makes = BuildMakes.#open.get(handoff.minted);
		if (!makes) {
			makes = new BuildMakes(handoff, output);
			BuildMakes.#open.set(handoff.minted, makes);
		}
		return makes;
	}

	static close(handoff: OpenRun): void {
		BuildMakes.#open.get(handoff.minted)?.close();
	}

	async make(
		recipe: Omit<Recipe, 'src'>,
		original: () => Uint8Array | Promise<Uint8Array>
	): Promise<Uint8Array> {
		const data = await this.#makes.get({ key: recipe_file(recipe), recipe, original });
		if (data === STALE) throw new Error('the build ended before the file was made');
		return data;
	}

	async card(
		recipe: Omit<Recipe, 'src'>,
		tail: string,
		draw_card: DrawCard,
		fetch_remote: FetchRemote
	): Promise<{ recipe: Omit<Recipe, 'src'>; data: Uint8Array }> {
		const plain = recipe_file(recipe);
		const kept = await this.#store.find(plain);
		if (kept) return { recipe, data: await fs.promises.readFile(kept.file) };
		const fetch = async (url: string): Promise<Uint8Array> =>
			new Uint8Array(await fs.promises.readFile(await fetch_remote(url, 'a share card')));
		const record = await this.#store.find(`${plain}${SHOWN}`);
		const urls = record && shown_urls(await fs.promises.readFile(record.file, 'utf8'));
		if (urls) {
			const reads = new Map<string, string>();
			for (const url of urls) reads.set(url, await source_id(await fetch(url)));
			const named = { ...recipe, id: card_shown_id(recipe.id, reads) };
			const hit = await this.#store.find(recipe_file(named));
			if (hit) return { recipe: named, data: await fs.promises.readFile(hit.file) };
		}
		const reads = new Map<string, string>();
		const data = await in_turn(this.#encodes, async () => {
			const png = await draw_card(tail, recipe.id, async (url) => {
				const bytes = await fetch(url.href);
				reads.set(url.href, await source_id(bytes));
				return bytes;
			});
			return (await pixels()).encode_recipe(png, recipe, this.#avif_effort);
		});
		const named = { ...recipe, id: card_shown_id(recipe.id, reads) };
		if (reads.size)
			await this.#store.keep(
				`${plain}${SHOWN}`,
				new TextEncoder().encode(JSON.stringify([...reads.keys()].sort()))
			);
		await this.#store.keep(recipe_file(named), data);
		return { recipe: named, data };
	}

	write(dest: string, data: Uint8Array): Promise<void> {
		return in_turn(this.#writes, async () => {
			await fs.promises.mkdir(path.dirname(dest), { recursive: true });
			await fs.promises.writeFile(dest, data);
		});
	}

	close(): void {
		BuildMakes.#open.delete(this.#minted);
		this.#scope.close();
	}
}

const HTTP_URL_RE = /^https?:\/\//i;

function shown_urls(text: string): string[] | null {
	let urls: unknown;
	try {
		urls = JSON.parse(text);
		// oxlint-disable-next-line ogygia/no-silent-failures -- a torn record is a miss: the card is drawn again and its record kept anew
	} catch {
		return null;
	}
	return Array.isArray(urls) &&
		urls.length > 0 &&
		urls.every((url) => typeof url === 'string' && HTTP_URL_RE.test(url))
		? (urls as string[])
		: null;
}

async function made(
	store: FileStore,
	key: string,
	recipe: Omit<Recipe, 'src'>,
	original: () => Uint8Array | Promise<Uint8Array>,
	avif_effort: number
): Promise<Uint8Array> {
	const kept = await store.find(key);
	if (kept) return fs.promises.readFile(kept.file);
	const bytes = await original();
	if ((await source_id(bytes)) !== recipe.id)
		throw new Error(`its original is not the source ${recipe.id} any more`);
	const data = await (await pixels()).encode_recipe(bytes, recipe, avif_effort);
	await store.keep(key, data);
	return data;
}

interface Job {
	recipe: Omit<Recipe, 'src'>;
	source: string;
	original: () => Uint8Array;
	remote?: URL;
	card?: string;
}

function jobs_of(
	handoff: OpenRun,
	cfg: RenderConfig,
	warmed: Iterable<WarmSource>,
	output: string
): Map<string, Job> {
	const jobs = new Map<string, Job>();
	for (const source of warmed)
		for (const name of source.presets) {
			const preset = cfg.presets[name];
			if (!preset) continue;
			lay_out({ ...source.desc, src: '' }, preset_request(preset), cfg, (recipe) => {
				const file = source.originals[recipe.id] ?? source.file;
				jobs.set(built_file(recipe), {
					recipe,
					source: file,
					original: () => fs.readFileSync(file)
				});
				return '';
			});
		}
	let noted: string[] = [];
	try {
		noted = fs.readFileSync(handoff.minted, 'utf8').split('\n').filter(Boolean);
		// oxlint-disable-next-line ogygia/no-silent-failures -- no notes: nothing was prerendered
	} catch {}
	for (const line of noted) {
		const recipe = parse_recipe(line);
		if (recipe === null)
			throw new OgygiaError('image_unsettled', {
				url: line,
				source: line,
				reason: 'not an image recipe'
			});
		const remote = remote_of_tail(recipe.tail);
		const card = card_of_tail(recipe.tail);
		jobs.set(built_file(recipe), {
			recipe,
			source:
				remote?.href ?? (card === null ? recipe.tail : `the card ${card.card} (${card.props})`),
			original: () => noted_original(output, recipe),
			...(remote !== null ? { remote } : {}),
			...(card !== null ? { card: recipe.tail } : {})
		});
	}
	return jobs;
}

/** How the build fetches a remote image a prerendered page names (a `remoteImage()`, or an image a
 *  card shows): its file in the build cache, under `image({ remote })` (./remote.ts
 *  `RemoteImages`); `where` names who asked, for a message. */
export type FetchRemote = (url: string, where: string) => Promise<string>;

/** How the build draws a card a prerendered page names: the own-size PNG of the card its tail
 *  names, when it is the source `id` (./card.ts `Cards.draw`), every remote image it shows read
 *  with `remote` (the build's remote fetch, so the build names the card by those bytes). */
export type DrawCard = (
	tail: string,
	id: string,
	remote: (url: URL) => Promise<Uint8Array>
) => Promise<Uint8Array>;

function no_card(tail: string): Promise<Uint8Array> {
	return Promise.reject(new Error(`its tail ${tail} names no card this build has`));
}

function no_remote(url: string, where: string): Promise<string> {
	return Promise.reject(
		new OgygiaError('image_remote_host', {
			where,
			url,
			entry: entry_for(new URL(url))
		})
	);
}

async function remote_made(
	makes: BuildMakes,
	recipe: Omit<Recipe, 'src'>,
	url: URL,
	fetch_remote: FetchRemote
): Promise<{ recipe: Omit<Recipe, 'src'>; data: Uint8Array }> {
	const bytes = await fs.promises.readFile(await fetch_remote(url.href, 'a prerendered page'));
	const named = { ...recipe, id: await source_id(bytes) };
	return { recipe: named, data: await makes.make(named, () => bytes) };
}

const SCHEMES: readonly Buffer[] = [Buffer.from('https:'), Buffer.from('http:')];
const SCHEME_CHAR_RE = /[A-Za-z0-9+.-]/;
const KIT_DEFAULT_ORIGIN = 'http://sveltekit-prerender';

function scheme_before(bytes: Buffer, i: number, from: number): number {
	for (const scheme of SCHEMES) {
		const start = i - scheme.length;
		if (start < from || !bytes.subarray(start, i).equals(scheme)) continue;
		const before = bytes[start - 1];
		if (before === undefined || !SCHEME_CHAR_RE.test(String.fromCharCode(before))) return start;
	}
	return -1;
}

function unmarked(bytes: Buffer, cut: Buffer, origin: string, name: string): Buffer {
	const parts: Buffer[] = [];
	let at = 0;
	for (let i = bytes.indexOf(cut); i !== -1; i = bytes.indexOf(cut, at)) {
		const scheme = scheme_before(bytes, i, at);
		if (scheme === -1) parts.push(bytes.subarray(at, i));
		else if (origin === '' || origin === KIT_DEFAULT_ORIGIN)
			throw new OgygiaError('image_mark_left', {
				file: name,
				form: "made it absolute (`new URL(src, page.url)`) while `kit.prerender.origin` is Kit's default, so the build cannot know the site's origin: set it"
			});
		else parts.push(bytes.subarray(at, scheme), Buffer.from(origin));
		at = i + cut.length;
	}
	parts.push(bytes.subarray(at));
	return Buffer.concat(parts);
}

function renamed_in(bytes: Buffer, renamed: ReadonlyMap<string, string>): Buffer {
	let out = bytes;
	for (const [from, to] of renamed) {
		const was = Buffer.from(`${BUILT_DIR}/${from}-`);
		if (out.indexOf(was) === -1) continue;
		const now = Buffer.from(`${BUILT_DIR}/${to}-`);
		const parts: Buffer[] = [];
		let at = 0;
		for (let i = out.indexOf(was); i !== -1; i = out.indexOf(was, at)) {
			parts.push(out.subarray(at, i), now);
			at = i + was.length;
		}
		parts.push(out.subarray(at));
		out = Buffer.concat(parts);
	}
	return out;
}

const KIT_REDIRECT_HEAD = Buffer.from('<script>location.href=');
const KIT_REDIRECT_REFRESH = Buffer.from('<meta http-equiv="refresh" content="0;url=');
// @why Kit writes a prerendered redirect as this page and keeps its location in memory, for the adapter (test: test/build-write.test.ts › a prerendered redirect to an image URL fails the build with a code, since Kit's redirect list the adapter reads keeps the mark)
function is_kit_redirect_page(bytes: Buffer): boolean {
	return (
		bytes.subarray(0, KIT_REDIRECT_HEAD.length).equals(KIT_REDIRECT_HEAD) &&
		bytes.indexOf(KIT_REDIRECT_REFRESH) !== -1
	);
}

function unmark(
	dir: string,
	mark: string,
	origin: string,
	renamed: ReadonlyMap<string, string>
): void {
	const cut = Buffer.from(mark);
	const label = Buffer.from(mark.slice(2));
	let names: string[];
	try {
		names = fs.readdirSync(dir, { recursive: true, encoding: 'utf8' });
		// oxlint-disable-next-line ogygia/no-silent-failures -- no prerendered folder: nothing was prerendered
	} catch {
		return;
	}
	for (const name of names) {
		const file = path.join(dir, name);
		if (!fs.statSync(file).isFile()) continue;
		const bytes: Buffer = fs.readFileSync(file);
		let out: Buffer = bytes;
		if (mark !== '' && bytes.indexOf(label) !== -1) {
			if (is_kit_redirect_page(bytes))
				throw new OgygiaError('image_mark_left', {
					file: name,
					form: "made it a redirect's location (Kit keeps a prerendered redirect's location in the list the adapter reads, which no plugin can mend: link the image from a page instead, or do not prerender the redirect)"
				});
			out = unmarked(bytes, cut, origin, name);
			if (out.indexOf(label) !== -1)
				throw new OgygiaError('image_mark_left', { file: name, form: 'escaped or encoded it' });
		}
		out = renamed_in(out, renamed);
		if (out !== bytes) fs.writeFileSync(file, out);
	}
}

const MARK_RE = /^\/\/[0-9a-f]{16}\.ogygia\.invalid$/;

function* files_of(dir: string): Generator<string> {
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		const at = path.join(dir, entry.name);
		if (entry.isDirectory()) yield* files_of(at);
		else if (entry.isFile()) yield at;
	}
}

/** Deletes every regular file of `output`'s prerendered folder that holds `mark` (one run's own),
 *  and follows no link: not the folder itself, nor one in it. It comes as a build fails, whose own
 *  error must stay the one said: if a file cannot be deleted, it warns and stops there. */
export function remove_marked(output: string, mark: string): void {
	const dir = path.join(output, 'prerendered');
	const label = Buffer.from(mark.slice(2));
	try {
		if (!MARK_RE.test(mark) || !fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) return;
		for (const file of files_of(dir))
			if (fs.readFileSync(file).indexOf(label) !== -1) fs.rmSync(file);
	} catch (error) {
		warn('image_pages_left', { reason: (error as Error).message });
	}
}

/** The server build's end: write every file the build makes (`warmed`, and the prerender's notes)
 *  under `<output>/client/<appDir>/`, then point every prerendered page at them. Whether it fails or
 *  not, the process (and what it starts after: an adapter's SPA fallback render) is handed a handoff
 *  that says it ended, with no notes and no mark. `output` is Kit's build output. Each name is added
 *  to `renamed` once its file is written, and the handoff gives them all. `late`: this build's
 *  prerender comes after (a Kit 3 watch rebuild), so the handoff says it is late, and the prerender
 *  finds the files the build has made by `renamed`. */
export async function write_built(
	handoff: OpenRun,
	cfg: RenderConfig,
	warmed: Iterable<WarmSource>,
	output: string,
	fetch_remote: FetchRemote = no_remote,
	draw_card: DrawCard = no_card,
	renamed: Map<string, string> = new Map(),
	late = false
): Promise<void> {
	if (!handoff.minted) return;
	const makes = BuildMakes.of(handoff, output);
	const client = path.join(output, 'client', cfg.paths.app_dir);
	try {
		const jobs = jobs_of(handoff, cfg, warmed, output);
		const settled = await Promise.allSettled(
			[...jobs].map(async ([name, { recipe, source, original, remote, card }]) => {
				try {
					if (card === undefined && remote === undefined) {
						const data = await makes.make(recipe, original);
						await makes.write(path.join(client, ...name.split('/')), data);
						return;
					}
					const made =
						card !== undefined
							? await makes.card(recipe, card, draw_card, fetch_remote)
							: await remote_made(makes, recipe, remote!, fetch_remote);
					const file = built_file(made.recipe);
					await makes.write(path.join(client, ...file.split('/')), made.data);
					if (made.recipe.id !== recipe.id) renamed.set(recipe.id, made.recipe.id);
				} catch (e) {
					throw new OgygiaError('image_unsettled', {
						url: built_url(cfg.paths, recipe),
						source,
						reason: (e as Error).message
					});
				}
			})
		);
		const origin = origin_of(handoff.minted);
		remove_run(handoff);
		const failures = settled.flatMap((s) => (s.status === 'rejected' ? [s.reason as Error] : []));
		if (failures.length) {
			// oxlint-disable-next-line ogygia/console-has-code -- build failures thrown to the caller: the first is thrown, the rest print their messages
			for (const more of failures.slice(1)) console.error(more.message);
			throw failures[0];
		}
		if (handoff.mark || renamed.size)
			unmark(path.join(output, 'prerendered'), handoff.mark, origin, renamed);
	} finally {
		makes.close();
		leave_handoff(ended_run(handoff, client, renamed, late));
	}
}

function ended_run(
	{ store, root, avif_effort, remote }: OpenRun,
	written: string,
	renamed: ReadonlyMap<string, string>,
	late: boolean
): EndedRun {
	return {
		kind: 'ended',
		store,
		root,
		avif_effort,
		remote,
		written,
		...(renamed.size ? { renamed: Object.fromEntries(renamed) } : {}),
		...(late ? { late: true } : {})
	};
}
