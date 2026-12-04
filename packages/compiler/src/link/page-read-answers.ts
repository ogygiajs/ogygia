import { V_SERVER_REGIONS } from '../ids.ts';
import { server_regions } from './server-manifest.ts';
import type { Program } from '../program.ts';
import type { PageReadsSink } from '../ctx.ts';
import { ExternalKitReach } from './external-kit.ts';

const KIT_PAGE_SPECIFIERS: readonly string[] = ['$app/state', '$app/stores'];
const KIT_RUNTIME_APP = '/runtime/app/';

/** Kit's modules as this build resolves them: its page modules, and the runtime directory that
 *  holds them. */
export interface KitModules {
	/** The ids `$app/state` and `$app/stores` resolve to (query-less, forward slashes). Every module
	 *  of Kit's page state counts as a page module ({@link is_kit_page}), not only these. */
	readonly pages: ReadonlySet<string>;
	/** Kit's runtime directory (ending in `/`), the parent of the page modules' `app/`; null when
	 *  they sit in no `runtime/app/` directory, and then the walk goes on where Kit's code leads.
	 *  The walk stops where an import leaves the directory above it, Kit's own source. */
	readonly runtime: string | null;
}

/** Kit's page modules and runtime, found by resolving `$app/state` and `$app/stores` the way the
 *  build resolves them (a linked or workspace Kit has no `@sveltejs/kit` in its path). Null when
 *  neither resolves. */
export async function kit_modules(
	resolve: (specifier: string) => Promise<{ id: string } | null | undefined>
): Promise<KitModules | null> {
	const pages = new Set<string>();
	for (const specifier of KIT_PAGE_SPECIFIERS) {
		let resolved: { id: string } | null | undefined = null;
		try {
			resolved = await resolve(specifier);
			// oxlint-disable-next-line ogygia/no-silent-failures -- a Kit without this module (Kit 3 has no $app/stores) leaves it out; none resolving answers null, which the build reports
		} catch {
			resolved = null;
		}
		if (resolved?.id) pages.add(clean(resolved.id));
	}
	if (!pages.size) return null;
	let runtime: string | null = null;
	for (const page of pages) {
		const at = page.lastIndexOf(KIT_RUNTIME_APP);
		if (at >= 0) {
			runtime = page.slice(0, at + KIT_RUNTIME_APP.length - 'app/'.length);
			break;
		}
	}
	return { pages, runtime };
}

/**
 * Is a module one of Kit's page modules? Kit keeps its page state in a directory: `$app/state`
 * resolves to its `index.js`, which re-exports the page `server.js` reads from the request, and
 * `$app/state/server.js` resolves too. So a page module is each resolved id, every module in the
 * directory of a resolved `index.*`, and every module in a directory named as a resolved file
 * (`stores.js` → `stores/`).
 */
export function is_kit_page(kit: KitModules, id: string): boolean {
	const c = clean(id);
	for (const page of kit.pages) {
		if (c === page) return true;
		const slash = page.lastIndexOf('/');
		const base = page.slice(slash + 1);
		if (base.startsWith('index.') && c.startsWith(page.slice(0, slash + 1))) return true;
		const dot = base.lastIndexOf('.');
		if (dot > 0 && c.startsWith(`${page.slice(0, slash + 1 + dot)}/`)) return true;
	}
	return false;
}

/** A module as the bundler's graph knows it. */
export type GraphInfo = {
	importedIds: readonly string[];
	dynamicallyImportedIds: readonly string[];
	/** `null` for a module the bundle left out (an external); a graph that does not say leaves it out */
	code?: string | null;
} | null;

/** What the build's answer to "which server regions read their page" is made from. */
export interface PageReadCx {
	readonly program: Program;
	graph(id: string): GraphInfo;
	module_ids(): Iterable<string>;
	/** The app root, where Node finds a package the bundle leaves out at run time. */
	readonly root: string;
	/** Does some code of the module reach the output (a rendered length above zero in some chunk)?
	 *  A module the output dropped (a barrel's re-export nothing uses) runs none of its reads. */
	rendered(id: string): boolean;
	/** The seed-shaping plugin's answers (`datashake()`); null when none is listed, and then every
	 *  region looks its page up. */
	readonly page_reads: Pick<PageReadsSink, 'keys' | 'server' | 'server_keys' | 'why'> | null;
	/** Kit's modules as the server build resolves them ({@link kit_modules}); null when they did
	 *  not resolve, and then every region looks its page up. */
	readonly kit: KitModules | null;
}

/** Why a server region reads its page: the import chain from its component to the first module
 *  that reads it (both ends included), and what that module reads; when its keys are not known, the
 *  chain to the module that made them not known, and why. */
export interface PageReadCause {
	readonly chain: readonly string[];
	readonly why: string;
	readonly line: number | null;
	/** Every `page.data` key the region's tree reads, its server render's and its islands' seeds
	 *  (empty when it reads only `page.params` / `page.route`); null when one read cannot be pinned,
	 *  and then its page lookup runs every server load. */
	readonly keys: ReadonlySet<string> | null;
}

type OwnRead = { why: string; line: number | null; keys: ReadonlySet<string> | null };

/** Each server region's answer, by island id: why it reads its page, or null when it reads none. */
export type PageReadAnswers = ReadonlyMap<string, PageReadCause | null>;

const clean = (id: string) => id.split('?')[0].split('\\').join('/');

/**
 * Each server region's answer, walking its component's static and dynamic imports breadth first, so
 * the chain a reader is named by is a shortest one. A module whose reads seed shaping did not pin
 * reads its page when it imports any of Kit's page modules ({@link is_kit_page}), whatever it takes
 * from them.
 *
 * A module the output dropped reads nothing when its reads were pinned (keys, `page.params`,
 * `page.route`): they sit in its own code, which never runs. An `'unknown'` module still reads
 * there, since the page may leave it by a re-export that has no code of its own.
 *
 * The walk follows what a region's render can run, so it stops at the two dispatchers that only
 * reach code other requests run: an import that leaves Kit's own source (the directory above its
 * runtime) for code that is not Kit's, such as `$app/server`'s `__sveltekit/server`, whose server
 * root imports the app's hooks and through them every region; and the server regions' loader (each
 * region it loads renders in its own request, under its own answer). Kit's own modules are walked
 * like any other, so a Kit component that reads the page (its default error page) reads it. Kit's
 * page modules are judged through their importers, which the walk reaches before it stops.
 *
 * A module the bundle left out (an external) has no code to walk: it reads the page when its
 * package can reach Kit's page state ({@link ExternalKitReach}), and that ends its chain.
 *
 * Null, and every region looks its page up, when no seed-shaping plugin is listed (a read that
 * names no page module, such as Kit's request context, is then seen by nothing) or when Kit's page
 * modules did not resolve (no module can be told apart as their importer).
 */
export function page_read_answers(cx: PageReadCx): PageReadAnswers | null {
	const page_reads = cx.page_reads;
	const kit = cx.kit;
	if (!kit || !page_reads) return null;
	const imports_kit_page = (ids: readonly string[]) => ids.some((id) => is_kit_page(kit, id));
	const unread = 'it imports $app/state or $app/stores, and seed shaping did not pin what it reads';
	const reads_itself = (id: string, info: GraphInfo): OwnRead | null => {
		const c = clean(id);
		const k = page_reads.keys(c);
		const s = page_reads.server(c);
		if (k === 'unknown' || s === 'unknown') {
			const why = page_reads.why(c) ?? {
				why: 'its reads of the page could not be pinned',
				line: null
			};
			return { ...why, keys: null };
		}
		if (k !== null || s !== null) {
			if (!cx.rendered(id)) return null;
			const sk = s === true ? page_reads.server_keys(c) : null;
			const keys = sk === 'unknown' ? null : new Set([...(k ?? []), ...(sk ?? [])]);
			if (k !== null && k.size > 0)
				return {
					why: `it reads page.data.${[...k].sort().join(', page.data.')}`,
					line: null,
					keys
				};
			if (s === true)
				return {
					why: 'its server render reads page.data, page.params or page.route',
					line: null,
					keys
				};
			return null;
		}
		if (is_kit_page(kit, c)) return null;
		if (
			info &&
			(imports_kit_page(info.importedIds) || imports_kit_page(info.dynamicallyImportedIds))
		)
			return { why: unread, line: null, keys: null };
		return null;
	};
	const ids_by_path = new Map<string, string[]>();
	for (const id of cx.module_ids()) {
		if (id.startsWith('\0')) continue;
		const c = clean(id);
		const ids = ids_by_path.get(c);
		if (ids) ids.push(id);
		else ids_by_path.set(c, [id]);
	}
	const kit_source =
		kit.runtime === null
			? null
			: kit.runtime.slice(0, kit.runtime.slice(0, -1).lastIndexOf('/') + 1);
	const in_kit = (id: string) => kit_source !== null && clean(id).startsWith(kit_source);
	const dispatches = (from: string, next: string) =>
		next.replace(/^\0/, '') === V_SERVER_REGIONS || (in_kit(from) && !in_kit(next));
	const external = new ExternalKitReach(cx.root);
	const left_out = (id: string) => !id.startsWith('\0') && cx.graph(id)?.code === null;
	const proven_clean = new Set<string>();
	const cause_of = (roots: readonly string[]): PageReadCause | null => {
		const from = new Map<string, string | null>();
		for (const r of roots) from.set(r, null);
		const chain_to = (id: string) => {
			const chain: string[] = [];
			for (let at: string | null = id; at !== null; at = from.get(at) ?? null)
				chain.unshift(clean(at));
			return chain;
		};
		let first: Omit<PageReadCause, 'keys'> | null = null;
		const keys = new Set<string>();
		const queue = [...roots];
		for (let i = 0; i < queue.length; i++) {
			const id = queue[i];
			if (proven_clean.has(id)) continue;
			const info = cx.graph(id);
			const own = reads_itself(id, info);
			if (own) {
				if (own.keys === null)
					return { chain: chain_to(id), why: own.why, line: own.line, keys: null };
				first ??= { chain: chain_to(id), why: own.why, line: own.line };
				for (const k of own.keys) keys.add(k);
			}
			if (!info) continue;
			for (const next of [...info.importedIds, ...info.dynamicallyImportedIds]) {
				if (from.has(next) || dispatches(id, next)) continue;
				from.set(next, id);
				if (!left_out(next)) queue.push(next);
				else if (external.reaches(next))
					return {
						chain: chain_to(next),
						why: 'it is a dependency the build left out, and its package can reach $app/state or $app/stores',
						line: null,
						keys: null
					};
			}
		}
		if (first) return { ...first, keys };
		for (const id of from.keys()) proven_clean.add(id);
		return null;
	};
	const out = new Map<string, PageReadCause | null>();
	for (const [iid, , reg] of server_regions(cx.program)) {
		const path = reg.componentPath ? clean(reg.componentPath) : null;
		const roots = path === null ? undefined : ids_by_path.get(path);
		out.set(
			iid,
			roots === undefined
				? {
						chain: path === null ? [] : [path],
						why: 'the server bundle has no module for its component',
						line: null,
						keys: null
					}
				: cause_of(roots)
		);
	}
	return out;
}
