import { V_SERVER_REGIONS } from '../ids.ts';
import { server_regions } from './server-manifest.ts';
import type { Program } from '../program.ts';
import type { PageReadsSink } from '../ctx.ts';

const KIT_PAGE_MODULE_RE = /\/@sveltejs\/kit\/src\/runtime\/app\/(?:state|stores)(?:[/.]|$)/;
const KIT_RUNTIME_RE = /\/@sveltejs\/kit\/src\/runtime\//;

/** A module as the bundler's graph knows it. */
export type GraphInfo = {
	importedIds: readonly string[];
	dynamicallyImportedIds: readonly string[];
} | null;

/** What the build's answer to "which server regions read their page" is made from. */
export interface PageReadCx {
	readonly program: Program;
	graph(id: string): GraphInfo;
	module_ids(): Iterable<string>;
	/** Does some code of the module reach the output (a rendered length above zero in some chunk)?
	 *  A module the output dropped (a barrel's re-export nothing uses) runs none of its reads. */
	rendered(id: string): boolean;
	/** The seed-shaping plugin's answers (`datashake()`); null when none is listed, and then the
	 *  import graph alone answers. */
	readonly page_reads: Pick<PageReadsSink, 'keys' | 'route' | 'none' | 'why'> | null;
}

/** Why a server region reads its page: the import chain from its component to the first module
 *  that reads it (both ends included), and what that module reads. */
export interface PageReadCause {
	readonly chain: readonly string[];
	readonly why: string;
	readonly line: number | null;
}

/** Each server region's answer, by island id: why it reads its page, or null when it reads none. */
export type PageReadAnswers = ReadonlyMap<string, PageReadCause | null>;

const clean = (id: string) => id.split('?')[0].split('\\').join('/');

/**
 * Each server region's answer, walking its component's static and dynamic imports breadth first, so
 * the chain a reader is named by is a shortest one. Without a seed-shaping plugin, a module that
 * imports Kit's page modules reads its page, whatever it takes from them.
 *
 * A module the output dropped reads nothing when its reads were pinned (keys, `page.params`,
 * `page.route`): they sit in its own code, which never runs. An `'unknown'` module still reads
 * there, since the page may leave it by a re-export that has no code of its own.
 *
 * The walk follows what a region's render can run, so it stops at the two dispatchers that only
 * reach code other requests run: Kit's runtime (whose server root imports the app's hooks, and
 * through them every region) and the server regions' loader (each region it loads renders in its
 * own request, under its own answer). Kit's page modules are still judged through their importers.
 */
export function page_read_answers(cx: PageReadCx): PageReadAnswers {
	const page_reads = cx.page_reads;
	const imports_kit_page = (ids: readonly string[]) =>
		ids.some((d) => KIT_PAGE_MODULE_RE.test(clean(d)));
	const unread = page_reads
		? 'it imports $app/state or $app/stores, and seed shaping never read it'
		: 'it imports $app/state or $app/stores, and no seed-shaping plugin (datashake()) is listed to read what it takes';
	const reads_itself = (
		id: string,
		info: GraphInfo
	): { why: string; line: number | null } | null => {
		const c = clean(id);
		if (page_reads) {
			const k = page_reads.keys(c);
			if (k === 'unknown')
				return (
					page_reads.why(c) ?? { why: 'its reads of the page could not be pinned', line: null }
				);
			if (k !== null) {
				if (!cx.rendered(id)) return null;
				if (k.size > 0)
					return {
						why: `it reads page.data.${[...k].sort().join(', page.data.')}`,
						line: null
					};
				if (page_reads.route(c))
					return {
						why: 'it reads page.params or page.route (or hands the page to a helper that may)',
						line: null
					};
				return null;
			}
			if (page_reads.none(c)) return null;
		}
		if (KIT_PAGE_MODULE_RE.test(c)) return null;
		if (
			info &&
			(imports_kit_page(info.importedIds) || imports_kit_page(info.dynamicallyImportedIds))
		)
			return { why: unread, line: null };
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
	const dispatches = (id: string) =>
		KIT_RUNTIME_RE.test(clean(id)) || id.replace(/^\0/, '') === V_SERVER_REGIONS;
	const proven_clean = new Set<string>();
	const cause_of = (roots: readonly string[]): PageReadCause | null => {
		const from = new Map<string, string | null>();
		for (const r of roots) from.set(r, null);
		const queue = [...roots];
		for (let i = 0; i < queue.length; i++) {
			const id = queue[i];
			if (proven_clean.has(id)) continue;
			const info = cx.graph(id);
			const own = reads_itself(id, info);
			if (own) {
				const chain: string[] = [];
				for (let at: string | null = id; at !== null; at = from.get(at) ?? null)
					chain.unshift(clean(at));
				return { chain, why: own.why, line: own.line };
			}
			if (!info) continue;
			for (const next of [...info.importedIds, ...info.dynamicallyImportedIds])
				if (!from.has(next) && !dispatches(next)) {
					from.set(next, id);
					queue.push(next);
				}
		}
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
						line: null
					}
				: cause_of(roots)
		);
	}
	return out;
}
