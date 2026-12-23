/**
 * ImageBuildEnd (internal/formal/designs/ImageBuildEnd.tla, promises/ImageBuildEndPromise.tla) on
 * the real `BuildEnd`: two app builds on one builder, their hooks called the way the plugin's hooks
 * call them (src/vite/index.ts), around a hand-built Kit, under Kit 2 and Kit 3, watched or not.
 *
 * Kit here is Kit as it is, as the rig's is: one output folder for the builder (#2241), and another
 * plugin's failed `writeBundle` removes nothing (#2249). Each leg's end is the stand-in for
 * `write_built`: it waits on a timer, names a file, points its leg's pages at their files (or,
 * failing under watch, removes those that still hold the leg's mark) and returns or throws.
 */
import { always, can, eventually, model, notChecked, pick, reaches, setting, state } from 'anumana';
import { scope, type Scope } from '@ogygia/machine';
import { BuildEnd, type Names, type ServerLeg } from '../../src/vite/build-end.ts';

const BUILDS = [1, 2] as const;
type Build = (typeof BUILDS)[number];
const MAX_EDITS = 1;

/** Kit's step in a leg's round, as the design names it. */
type KitStep = 'none' | 'started' | 'written' | 'prerendered' | 'closed' | 'failed' | 'adapted';
type HookKind = 'close' | 'written' | 'restart';

interface Page {
	by: number;
	round: number;
	marked: boolean;
}

interface Published {
	by: number;
	round: number;
	failed: boolean;
	page: Page;
	/** The end of the leg's round returned. */
	end_ok: boolean;
}

/** A hook out: its kind and the app build it is of. */
interface Hook {
	kind: HookKind | 'start';
	b: Build;
}

const EMPTY: Page = { by: 0, round: 0, marked: false };
/** Where a Kit 3 leg's round may be when an edit rebuilds it. */
const KIT3_EDITABLE: ReadonlySet<KitStep> = new Set([
	'written',
	'prerendered',
	'failed',
	'adapted'
]);

/** The real `BuildEnd`, Kit's folder and adapter, and what each hook and end did. */
class ImageBuildEndWorld {
	readonly #code = new BuildEnd();
	readonly #kit: '2' | '3';
	readonly #watch: boolean;
	readonly #apps: Record<Build, object> = { 1: {}, 2: {} };
	readonly #legs = new Map<Build, ServerLeg>();
	/** Owns the timers each end waits on. */
	readonly #owner: Scope = scope();
	seen = state({
		cur: 0,
		hooks: { 1: 'none', 2: 'none' } as Record<Build, 'none' | 'open' | 'closed' | 'failed'>,
		kit: { 1: 'none', 2: 'none' } as Record<Build, KitStep>,
		round: { 1: 0, 2: 0 } as Record<Build, number>,
		/** What each leg's last `start()` answered: its end runs late. */
		late: { 1: false, 2: false } as Record<Build, boolean>,
		edits: 0,
		folder: EMPTY,
		published: null as Published | null,
		/** How the end of each leg's round landed. */
		end_ran: { 1: 'no', 2: 'no' } as Record<Build, 'no' | 'ok' | 'fail'>,
		/** An end of the app build landed: it named a file. */
		named: { 1: false, 2: false } as Record<Build, boolean>,
		/** The app build opened and has not settled its last hook or a rebuild's start. */
		owes: { 1: false, 2: false } as Record<Build, boolean>,
		/** Its leg was written while its hooks run, and the end it owes has not been called. */
		owed: { 1: false, 2: false } as Record<Build, boolean>,
		hook: null as Hook | null,
		/** The end out: whose leg, and how it was called. */
		call: null as { leg: Build; late: boolean; sees: boolean; ok: boolean } | null,
		/** The end out ran from a hook whose app build is the end's leg's. */
		ran_by: null as Build | null,
		no_leg: false,
		open_told_wrong: false,
		hook_ended_another: false,
		hook_failed_wrong: false,
		rebuild_threw: false,
		late_wrong: false,
		names_lost: false,
		owed_at_rebuild: false,
		owed_failures: 0,
		owed_said: 0,
		/** In this step: a late end was handed the names an earlier end gave. */
		late_sees_names: false,
		/** In this step: a rebuild's start ran the end its app build owed. */
		owed_ran_at_rebuild: false,
		/** In this step: an adapter published pages that point at their files. */
		published_whole: false
	});

	constructor(kit: '2' | '3', watch: boolean) {
		this.#kit = kit;
		this.#watch = watch;
		console.warn = this.#heard.bind(this);
	}

	open(): void {
		this.#new_step();
		const b = pick(...BUILDS);
		const prior = b === 1 || this.seen.hooks[(b - 1) as Build] !== 'none';
		if (!this.#idle() || this.seen.hooks[b] !== 'none' || !prior) return;
		if (this.#kit === '2' && b !== 1) return;
		const owed = this.seen.cur === 0 ? false : this.seen.owes[this.seen.cur as Build];
		const short = this.#code.open(this.#apps[b]);
		if (short !== owed) this.seen.open_told_wrong = true;
		this.seen.hooks[b] = 'open';
		this.seen.owes[b] = true;
		this.seen.cur = b;
	}

	close(): void {
		this.#new_step();
		const b = pick(...BUILDS);
		if (!this.#idle() || this.seen.hooks[b] !== 'open') return;
		const ready =
			this.#kit === '3'
				? this.seen.kit[b] === 'prerendered' && this.seen.round[b] === 1
				: this.seen.kit[b] === 'none';
		if (!ready) return;
		this.seen.hook = { kind: 'close', b };
		this.#code
			.close(this.#apps[b])
			.then(this.#closed.bind(this, b, true), this.#closed.bind(this, b, false));
	}

	start(): void {
		this.#new_step();
		const b = pick(...BUILDS);
		const hooks = this.#kit === '3' ? 'open' : 'closed';
		if (!this.#idle() || this.seen.kit[b] !== 'none' || this.seen.cur !== b) return;
		if (this.seen.hooks[b] !== hooks) return;
		const leg = this.#code.leg(this.#watch);
		if (leg === null) {
			this.seen.no_leg = true;
			return;
		}
		this.#legs.set(b, leg);
		this.seen.round[b] = 1;
		this.seen.kit[b] = 'started';
		this.seen.end_ran[b] = 'no';
		this.seen.hook = { kind: 'start', b };
		leg.start().then(this.#started.bind(this, b), this.#start_threw.bind(this, b));
	}

	written(): void {
		this.#new_step();
		const b = pick(...BUILDS);
		const leg = this.#legs.get(b);
		const step = this.#kit === '2' ? 'prerendered' : 'started';
		if (!this.#idle() || leg === undefined || this.seen.kit[b] !== step) return;
		this.seen.hook = { kind: 'written', b };
		this.seen.owed[b] = this.seen.hooks[b] === 'open';
		leg
			.written(this.#end.bind(this, b), true)
			.then(this.#wrote.bind(this, b, true), this.#wrote.bind(this, b, false));
	}

	prerender(): void {
		this.#new_step();
		const b = pick(...BUILDS);
		const step = this.#kit === '2' ? 'started' : 'written';
		if (!this.#idle() || this.seen.kit[b] !== step) return;
		this.seen.folder = { by: b, round: this.seen.round[b], marked: !this.seen.late[b] };
		this.seen.kit[b] = 'prerendered';
	}

	other_fails(): void {
		this.#new_step();
		if (!this.#idle() || this.#kit !== '2' || this.seen.kit[1] !== 'prerendered') return;
		this.seen.kit[1] = 'failed';
	}

	compile_fails(): void {
		this.#new_step();
		const b = pick(...BUILDS);
		if (!this.#idle() || this.seen.kit[b] !== 'started') return;
		this.seen.kit[b] = 'failed';
	}

	adapt(): void {
		this.#new_step();
		const b = pick(...BUILDS);
		const step = this.seen.kit[b];
		const ready =
			this.#kit === '2'
				? step === 'written' || step === 'failed'
				: step === 'closed' || (this.seen.round[b] > 1 && step === 'prerendered');
		if (!this.#idle() || !ready) return;
		const page = { ...this.seen.folder };
		const failed = step === 'failed';
		this.seen.published = {
			by: b,
			round: this.seen.round[b],
			failed,
			page,
			end_ok: this.seen.end_ran[b] === 'ok'
		};
		this.seen.kit[b] = 'adapted';
		if (!failed && page.by === b && !page.marked) this.seen.published_whole = true;
	}

	edit(): void {
		this.#new_step();
		const b = pick(...BUILDS);
		const leg = this.#legs.get(b);
		const step = this.seen.kit[b];
		const ready = this.#kit === '2' ? step === 'adapted' : KIT3_EDITABLE.has(step);
		if (!this.#idle() || !this.#watch || this.seen.edits >= MAX_EDITS) return;
		if (leg === undefined || !ready) return;
		this.seen.edits++;
		this.seen.round[b]++;
		this.seen.end_ran[b] = 'no';
		this.seen.hook = { kind: 'restart', b };
		leg.start().then(this.#started.bind(this, b), this.#start_threw.bind(this, b));
	}

	ends_before_publish(): boolean {
		const p = this.seen.published;
		return p === null || p.failed || p.end_ok;
	}

	ships_none_of_its_own_missing(): boolean {
		const p = this.seen.published;
		return p === null || p.failed || !p.page.marked || p.page.by !== p.by;
	}

	ships_no_missing(): boolean {
		const p = this.seen.published;
		return p === null || p.failed || !p.page.marked;
	}

	no_later_publish(): boolean {
		const p = this.seen.published;
		return p === null || !p.page.marked || p.page.by !== p.by || p.page.round === p.round;
	}

	no_hook_ends_another(): boolean {
		return !this.seen.hook_ended_another;
	}

	fails_last_hook(): boolean {
		return !this.seen.hook_failed_wrong;
	}

	none_owed_on_rebuild(): boolean {
		return !this.seen.owed_at_rebuild;
	}

	owed_failure_said(): boolean {
		return this.seen.owed_failures === this.seen.owed_said;
	}

	rebuild_goes_on(): boolean {
		return !this.seen.rebuild_threw;
	}

	late_only_rebuild(): boolean {
		return !this.seen.late_wrong;
	}

	names_found(): boolean {
		return !this.seen.names_lost;
	}

	told_short(): boolean {
		return !this.seen.open_told_wrong;
	}

	leg_given(): boolean {
		return !this.seen.no_leg;
	}

	hooks_settle(): boolean {
		return this.#idle();
	}

	late_end_sees_names(): boolean {
		return this.seen.late_sees_names;
	}

	owed_end_ran_at_rebuild(): boolean {
		return this.seen.owed_ran_at_rebuild;
	}

	whole_pages_published(): boolean {
		return this.seen.published_whole;
	}

	#idle(): boolean {
		return this.seen.hook === null && this.seen.call === null;
	}

	/** The witnesses of `reaches` say what happened in this step only. */
	#new_step(): void {
		this.seen.late_sees_names = false;
		this.seen.owed_ran_at_rebuild = false;
		this.seen.published_whole = false;
	}

	/** Leg `leg`'s end, the stand-in for `write_built`: called by the hook out. */
	async #end(leg: Build, names: Names, late: boolean): Promise<void> {
		const hook = this.seen.hook;
		const ok = pick(true, false);
		this.seen.call = { leg, late, sees: names.size > 0, ok };
		this.seen.ran_by = hook?.b ?? null;
		if (hook === null || hook.b !== leg || hook.kind === 'start')
			this.seen.hook_ended_another = true;
		const rebuild = hook?.kind === 'written' && this.seen.round[leg] > 1 && this.#kit === '3';
		if (late !== rebuild) this.seen.late_wrong = true;
		if (late && names.size > 0 !== this.seen.named[leg]) this.seen.names_lost = true;
		if (late && names.size > 0) this.seen.late_sees_names = true;
		if (hook?.kind === 'restart') this.seen.owed_ran_at_rebuild = true;
		this.seen.owed[leg] = false;
		await new Promise<void>(this.#wait.bind(this));
		this.#new_step();
		names.set(`leg ${leg}, end ${names.size + 1}`, 'named');
		this.seen.named[leg] = true;
		this.seen.call = null;
		this.seen.end_ran[leg] = ok ? 'ok' : 'fail';
		const f = this.seen.folder;
		const mine = f.by === leg && f.marked && !late;
		if (hook?.kind === 'restart' && !ok) this.seen.owed_failures++;
		if (ok && mine) this.seen.folder = { ...f, marked: false };
		if (!ok && mine && this.#watch) this.seen.folder = EMPTY;
		if (!ok) throw new Error('a file was not made');
	}

	#wait(resolve: () => void): void {
		this.#owner.timeout(resolve, 1);
	}

	#closed(b: Build, ok: boolean): void {
		const call_ok = this.seen.end_ran[b];
		const ran = this.seen.ran_by === b;
		this.seen.hook = null;
		this.seen.ran_by = null;
		this.seen.owes[b] = false;
		this.seen.hooks[b] = ok ? 'closed' : 'failed';
		if (this.#kit === '3') this.seen.kit[b] = ok ? 'closed' : 'failed';
		if (ran && ok !== (call_ok === 'ok')) this.seen.hook_failed_wrong = true;
	}

	#started(b: Build, late: boolean): void {
		const rebuild = this.seen.hook?.kind === 'restart';
		this.seen.hook = null;
		this.seen.ran_by = null;
		this.seen.late[b] = late;
		this.seen.kit[b] = 'started';
		if (!rebuild) return;
		this.seen.owes[b] = false;
		if (this.seen.owed[b]) this.seen.owed_at_rebuild = true;
	}

	#start_threw(b: Build): void {
		this.seen.hook = null;
		this.seen.ran_by = null;
		this.seen.kit[b] = 'failed';
		this.seen.rebuild_threw = true;
	}

	#wrote(b: Build, ok: boolean): void {
		this.seen.hook = null;
		this.seen.ran_by = null;
		this.seen.kit[b] = ok ? 'written' : 'failed';
	}

	#heard(message: unknown): void {
		if (String(message).includes('image_owed_end')) this.seen.owed_said++;
	}
}

function setup(): void {
	const kit = setting('Kit', ['2', '3'] as const);
	const watch = setting('watch', [false, true]);
	const w = new ImageBuildEndWorld(kit, watch);
	can("this plugin's first buildApp of an app build (open)", w.open.bind(w));
	can("this plugin's last buildApp of an app build (close)", w.close.bind(w));
	can("an app build's server leg starts (leg, start)", w.start.bind(w));
	can("this plugin's writeBundle of a leg (written)", w.written.bind(w));
	can("Kit prerenders a leg's pages into its output folder", w.prerender.bind(w));
	can("Kit 2: another plugin's writeBundle fails before this plugin's", w.other_fails.bind(w));
	can("a leg's round fails to compile", w.compile_fails.bind(w));
	can("Kit's adapter publishes the output folder", w.adapt.bind(w));
	can('under watch, an edit rebuilds a leg (start again)', w.edit.bind(w));
	always(
		'a build that publishes and did not fail ran its end, without a failure, before',
		w.ends_before_publish.bind(w)
	);
	always(
		"an adapter that did not fail never publishes its own app build's pages that hold the mark",
		w.ships_none_of_its_own_missing.bind(w)
	);
	always(
		'an adapter that did not fail never publishes a page that holds a mark',
		w.ships_no_missing.bind(w)
	).knownBroken('#2241');
	always(
		'a publish never holds a marked page an earlier round of its own leg prerendered',
		w.no_later_publish.bind(w)
	).knownBroken('#2249');
	always("no hook runs another app build's end", w.no_hook_ends_another.bind(w));
	always('the last hook that ran an end settles as that end did', w.fails_last_hook.bind(w));
	always(
		"a rebuild never starts with its app build's end still owed",
		w.none_owed_on_rebuild.bind(w)
	);
	always(
		'each owed end a rebuild runs that fails is said once (image_owed_end)',
		w.owed_failure_said.bind(w)
	);
	always("a rebuild's start never fails for an owed end", w.rebuild_goes_on.bind(w));
	always(
		"an end runs late exactly when it is a Kit 3 watch rebuild's, run as the leg is written",
		w.late_only_rebuild.bind(w)
	);
	always(
		"a late end is handed every name the app build's earlier ends gave",
		w.names_found.bind(w)
	);
	always('open answers whether the app build before still owed its end', w.told_short.bind(w));
	always("the app build's first bundle gets a server leg", w.leg_given.bind(w));
	eventually('every hook settles, and so does the end it ran', w.hooks_settle.bind(w));
	reaches('a late end is handed the names an earlier end gave', w.late_end_sees_names.bind(w));
	reaches("a rebuild's start runs the end its app build owed", w.owed_end_ran_at_rebuild.bind(w));
	reaches('an adapter publishes pages that point at their files', w.whole_pages_published.bind(w));
	notChecked(
		'a bundle other than the leg, a leg written to another output folder, and a leg written twice in one round',
		'a hook of an app build while its own end runs (the lock), and a leg that starts after a newer app build opened',
		'the remote and card renames, and the files themselves (build-files.ts)',
		`more than ${BUILDS.length} app builds, or ${MAX_EDITS} edit`
	);
}

model('image build end', { steps: 12 }, setup);
