import { parse } from 'svelte/compiler';
import { islandVirtualId, wrapperVirtualId } from '../ids.ts';
import { CLIENT_BINDING_STUB, transformHost } from '../region/transform.ts';

/** One marked region of a component, as the build sees it. */
export interface InspectedRegion {
	/** the import specifier, e.g. `'./Counter.svelte'` */
	component: string;
	/** the local name, e.g. `'Counter'` */
	local: string;
	/** what the transform made it: `'hydrate'`, `'defer'` or `'lake'` (its own kind names), or
	 *  `'(mark only)'` when the transform made nothing of the mark (the build failed, or a mark it
	 *  leaves alone) */
	kind: string;
	/** the import attributes as written: `wake`, `render`, `fetch`, `region`, `keep`, `preset`,
	 *  `margin`, and any other on a marked import */
	attributes: Record<string, string>;
	/** the build id; `''` when the transform made nothing of the mark */
	id: string;
	/** one plain sentence: where its HTML comes from, when its JS runs, how props cross */
	explain: string;
}

/** What the build does to one component: {@link inspectRegions}. */
export interface RegionInspection {
	/** both build legs (server and client) accept the component */
	ok: boolean;
	/** the first build error, with the leg that raised it; null when ok */
	error: { leg: 'server' | 'client'; code: string | null; message: string } | null;
	/** the rewritten host module (server leg); null when the server leg failed */
	code: string | null;
	regions: InspectedRegion[];
}

/** A marked import as written: `import X from './X.svelte' with { … }`. */
export interface Mark {
	local: string;
	component: string;
	attributes: Record<string, string>;
}

const MARK_KEYS: ReadonlySet<string> = new Set([
	'wake',
	'fetch',
	'render',
	'region',
	'keep',
	'preset',
	'margin'
]);

/** A host's build context for one source: a real path, no file reads, the dev shape. */
export function inspect_ctx(ssr: boolean, route_csr = false): Parameters<typeof transformHost>[2] {
	return {
		root: '/repl',
		libDir: '/repl/src/lib',
		readFile: () => null,
		dev: true,
		virtualPathFor: (_host: string, iid: string) => islandVirtualId(iid),
		wrapperPathFor: (_host: string, iid: string) => wrapperVirtualId(iid),
		devUrlFor: (virtual: string) => `/@id/${virtual}`,
		visibleMargin: undefined,
		presets: {},
		importKeys: undefined,
		idSalt: '',
		linkVirtualIsland: true,
		clientBindingStub: CLIENT_BINDING_STUB,
		routeCsr: route_csr,
		ssr
	};
}

/** The marked imports of a component's scripts (instance and module), in source order. */
export function parse_marks(source: string): Mark[] {
	let ast: ReturnType<typeof parse>;
	try {
		ast = parse(source, { modern: true });
		// oxlint-disable-next-line ogygia/no-silent-failures -- a file Svelte cannot parse has no marks to list (its build says why)
	} catch {
		return [];
	}
	const bodies: Array<Record<string, unknown>> = [];
	const inst = (ast as { instance?: { content?: { body?: unknown[] } } }).instance;
	const mod = (ast as { module?: { content?: { body?: unknown[] } } }).module;
	if (inst?.content?.body) bodies.push(...(inst.content.body as Array<Record<string, unknown>>));
	if (mod?.content?.body) bodies.push(...(mod.content.body as Array<Record<string, unknown>>));

	const marks: Mark[] = [];
	for (const node of bodies) {
		if (node.type !== 'ImportDeclaration') continue;
		const attributes: Record<string, string> = {};
		for (const a of (node.attributes as Array<Record<string, never>>) || []) {
			const key =
				(a.key as { name?: string; value?: string })?.name ?? (a.key as { value?: string })?.value;
			const value = (a.value as { value?: unknown })?.value;
			if (key && typeof value === 'string') attributes[key] = value;
		}
		if (!Object.keys(attributes).some((k) => MARK_KEYS.has(k))) continue;
		const local =
			(node.specifiers as Array<{ local?: { name?: string } }>)?.[0]?.local?.name ?? '?';
		const component = (node.source as { value: string }).value;
		marks.push({ local, component, attributes });
	}
	return marks;
}

/** A path's last segment, without its query. */
export const base_name = (p?: string | null): string =>
	p ? p.split('?')[0].split('/').pop() || p : '';

/** A `render: 'deferred'` region's timing (its `fetch`, default load); null for anything else. */
export const hole_fetch = (attributes: Record<string, string | undefined>): string | null =>
	attributes.render === 'deferred' ? String(attributes.fetch ?? 'load') : null;

/** One plain sentence on what a mark's attributes make it at runtime. */
export function explain_mark(a: Record<string, string | undefined>): string {
	if (a.region === 'raw')
		return 'a held region marked `raw` — server picks it, it renders as HTML and ships no JS.';
	const fetch = hole_fetch(a);
	if (fetch != null)
		return `a server island. Its HTML is fetched later from a signed endpoint (on ${fetch}); show \`ogygiaFallback\` while it loads. Not interactive unless it nests its own wake island.`;
	if (a.render === 'live')
		return 'a live region — baked at request, then revalidated in the background and morphed in place.';
	if (a.wake === 'none')
		return 'a lake — heavy static subtree frozen to server HTML inside an island; ships no JS of its own.';
	const keep = a.keep
		? ` It is kept across SPA navigation as "${a.keep}" — its live \`$state\` survives the nav.`
		: '';
	return `an island. Its own hydration root; JS wakes on ${a.wake ?? 'load'}. Props cross by value (devalue) — functions never cross, captured host state is a snapshot.${keep}`;
}

/** An error's message and its code (an ogygia error carries one), as a result holds them. */
export function error_of(e: unknown): { code: string | null; message: string } {
	const code = (e as { code?: unknown } | null)?.code;
	return {
		code: typeof code === 'string' ? code : null,
		message: e instanceof Error ? e.message : String(e)
	};
}

/** The marks, each joined to what the transform made of it (by the component's file name). */
export function regions_of(
	marks: readonly Mark[],
	made: readonly { componentPath?: string | null; kind?: string; id: string }[]
): InspectedRegion[] {
	const by_component = new Map<string, (typeof made)[number]>();
	for (const r of made) if (r.componentPath) by_component.set(base_name(r.componentPath), r);
	return marks.map((m) => {
		const hit = by_component.get(base_name(m.component));
		return {
			component: m.component,
			local: m.local,
			kind: hit?.kind ?? '(mark only)',
			attributes: m.attributes,
			id: hit?.id ?? '',
			explain: explain_mark(m.attributes)
		};
	});
}

/**
 * What the build does to one component: the real region transform, run on both legs (server, then
 * client) as a build runs it. Node only; reads no file.
 *
 * ```ts
 * import { inspectRegions } from 'ogygia/inspect';
 * const r = inspectRegions(source, { filename: 'Cart.svelte' });
 * if (!r.ok) throw new Error(r.error!.message);
 * for (const region of r.regions) console.log(region.component, region.kind, region.explain);
 * ```
 *
 * It never throws on any string: a source the build refuses comes back with `ok: false` and the
 * build's own error.
 */
export function inspectRegions(
	source: string,
	options: { filename?: string; csr?: boolean } = {}
): RegionInspection {
	const id = `/repl/src/routes/${options.filename ?? 'App.svelte'}`;
	const csr = options.csr === true;
	const marks = parse_marks(source);
	let made: ReturnType<typeof transformHost> = null;
	let error: RegionInspection['error'] = null;
	let code: string | null = null;
	try {
		made = transformHost(source, id, inspect_ctx(true, csr));
		code = made?.code ?? source;
	} catch (e) {
		error = { leg: 'server', ...error_of(e) };
	}
	if (!error)
		try {
			transformHost(source, id, inspect_ctx(false, csr));
		} catch (e) {
			error = { leg: 'client', ...error_of(e) };
		}
	return { ok: !error, error, code, regions: regions_of(marks, made?.islands ?? []) };
}
