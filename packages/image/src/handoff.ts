/**
 * What the plugin hands the processes of one `vite build` or dev server, and which originals the
 * endpoint may read. Reads the environment only: no file system, so the server realm loads it in any
 * runtime.
 *
 * @packageDocumentation
 */
import { DEFAULT_AVIF_EFFORT } from './config.ts';

/** What the plugin hands the processes of one `vite build` or dev server (and Kit's prerender
 *  worker, which inherits the environment): the store's folder, the file the prerender notes its
 *  recipes in, and the build's mark. Internal: the plugin writes it, nothing else should. */
export const BUILD_ENV = '__OGYGIA_IMAGE_BUILD';

interface Handed {
	/** The store's folder. */
	store: string;
	/** The app's root (Vite's `root`). */
	root: string;
	/** The AVIF effort the build makes its files at (`sharp({ effort: { avif } })`). */
	avif_effort: number;
	/** The folder remote images are fetched into, each named {@link REMOTE_NAME_RE} and its
	 *  extension. */
	remote: string;
}

/** A build whose end has not run. */
export interface OpenRun extends Handed {
	kind: 'open';
	/** The file every recipe a prerendered page names is noted in, one per line (its path below
	 *  the endpoint's prefix, unsigned: the build's end makes each). */
	minted: string;
	/** What a prerendered page's file URL starts with until the build's end makes the file: a host no
	 *  crawler follows (`//<random>.ogygia.invalid`), removed from every prerendered page then. Empty
	 *  in a run whose end is late: its prerender comes after. */
	mark: string;
}

/** A build whose end has run: no notes and no mark, so nothing can note a file in it, mark a page
 *  with it, or end it again. */
export interface EndedRun extends Handed {
	kind: 'ended';
	/** The client output's app folder its files sit under. A page rendered after the end (an adapter's
	 *  SPA fallback) names those files as they are. */
	written: string;
	/** The source id each remote image's files were named by instead (its bytes', in place of its
	 *  URL's), by the URL's id. */
	renamed?: Readonly<Record<string, string>>;
	/** The end ran before this build's prerender (a Kit 3 watch rebuild, whose prerender comes after
	 *  every plugin hook): a page names only files under `written`, found by `renamed` too, and
	 *  naming any other fails its render (`image_watch_rebuild`). */
	late?: true;
}

/** A dev server or a preview. */
export interface Served extends Handed {
	kind: 'served';
}

/** The handoff of this process, when it runs under the plugin. */
export type BuildHandoff = OpenRun | EndedRun | Served;

/** Leaves `handoff` in the environment, for this process and the workers it starts. */
export function leave_handoff(handoff: BuildHandoff): void {
	const { kind, ...rest } = handoff;
	const wire = { minted: '', mark: '', written: '' };
	process.env[BUILD_ENV] = JSON.stringify({ ...wire, ...rest });
}

/** The name of a remote image's file in the build cache, before its extension: a hash of its
 *  URL. */
export const REMOTE_NAME_RE: RegExp = /^[0-9a-f]{32}$/;

/** The handoff the plugin left in the environment, or null on a live server. */
export function build_handoff(): BuildHandoff | null {
	const raw = typeof process === 'undefined' ? undefined : process.env[BUILD_ENV];
	if (!raw) return null;
	const v = JSON.parse(raw) as Partial<Omit<OpenRun, 'kind'> & Omit<EndedRun, 'kind'>>;
	if (typeof v.store !== 'string' || typeof v.minted !== 'string') return null;
	const handed: Handed = {
		store: v.store,
		root: typeof v.root === 'string' ? v.root : '',
		avif_effort: typeof v.avif_effort === 'number' ? v.avif_effort : DEFAULT_AVIF_EFFORT,
		remote: typeof v.remote === 'string' ? v.remote : ''
	};
	if (typeof v.written === 'string' && v.written !== '')
		return {
			kind: 'ended',
			...handed,
			written: v.written,
			...(v.renamed !== null && typeof v.renamed === 'object' ? { renamed: v.renamed } : {}),
			...(v.late === true ? { late: true } : {})
		};
	if (v.minted === '') return { kind: 'served', ...handed };
	return {
		kind: 'open',
		...handed,
		minted: v.minted,
		mark: typeof v.mark === 'string' ? v.mark : ''
	};
}

/** Images under `src/` that are never published: the server's own folder and test files. The
 *  plugin's sources glob leaves out the same. */
export const UNPUBLISHED_RE: RegExp =
	/^src\/lib\/server\/|(?:^|\/)__tests__\/|\.(?:test|spec)\.[^/]+$/;

const RASTER_RE = /\.(?:png|jpe?g|webp|avif|gif|tiff?)$/i;

/** Is `rel` (a path from the app's root) an original the image endpoint may read: a raster under
 *  `src/` that is published (what the sources glob takes)? */
export function published(rel: string): boolean {
	return rel.startsWith('src/') && RASTER_RE.test(rel) && !UNPUBLISHED_RE.test(rel);
}
