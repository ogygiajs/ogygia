import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** A page of a real app the size gate loads (apps/palaestra/e2e/bundle-size.ts). */
export type SizePage = {
	name: string;
	blurb: string;
	/** The app's directory, from the repo root. */
	app: string;
	path: string;
	/** How many regions the page holds, every one awake once it is measured (at least one). */
	regions: number;
	/** The most its JS may weigh, brotli bytes. */
	budget: number;
};

/**
 * The size gate's pages: every JS a production build's page loads in Chromium until its regions are
 * awake, each response and inline script brotli on its own (Svelte, the app's code and every lazy
 * chunk included). `budget` is kept a little over the measured weight, above the build's run-to-run
 * wobble (#2660): a cut lowers it. The gate, the CI planner and the size job all read this list.
 */
export const PAGES: readonly SizePage[] = [
	{
		name: 'One island',
		blurb: "a csr=false page, one wake: 'load' island, router off (apps/one-island)",
		app: 'apps/one-island',
		path: '/',
		regions: 1,
		budget: 48_200
	}
];

/** The pages whose app is in the checkout at `root`. On the PR's own checkout a missing app stops
 *  the gate; on another (`base`: the PR's base, measured with `--core`) it is left out. */
export function page_apps(root: string, base: boolean): SizePage[] {
	const out: SizePage[] = [];
	for (const p of PAGES) {
		if (existsSync(join(root, p.app, 'package.json'))) out.push(p);
		else if (!base) throw new Error(`size-pages: ${p.app} is not in ${root}`);
	}
	return out;
}

/** Each page app's package name. */
export function page_packages(root: string, base: boolean): string[] {
	return page_apps(root, base).map(
		(p) =>
			(JSON.parse(readFileSync(join(root, p.app, 'package.json'), 'utf8')) as { name: string }).name
	);
}

/** Turbo filters that build what each page app depends on. */
export function size_filters(root: string, base: boolean): string[] {
	return page_packages(root, base).map((name) => `--filter=${name}^...`);
}

const SCRIPT_RE = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const TYPE_RE = /\btype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i;
const SRC_RE = /\bsrc\s*=/i;
const JS_TYPE_RE = /^(?:module|(?:text|application)\/(?:x-)?(?:java|ecma)script)$/i;

/** The text of each inline script in `html` a browser runs as JS. */
export function inline_scripts(html: string): string[] {
	const out: string[] = [];
	for (const [, attrs, body] of html.matchAll(SCRIPT_RE)) {
		if (SRC_RE.test(attrs)) continue;
		const t = TYPE_RE.exec(attrs);
		const type = (t?.[1] ?? t?.[2] ?? t?.[3] ?? '').trim();
		if (type === '' || JS_TYPE_RE.test(type)) out.push(body);
	}
	return out;
}

/** What says a measured load was not a working page: none when it was. */
export function page_faults(load: {
	expected: number;
	regions: number;
	hydrated: number;
	failures: readonly string[];
}): string[] {
	if (load.expected < 1) throw new Error('size-pages: a page holds at least one region');
	const out = [...load.failures];
	if (load.regions !== load.expected)
		out.push(`${load.regions} regions on the page, ${load.expected} expected`);
	if (load.hydrated !== load.regions)
		out.push(`${load.regions - load.hydrated} of ${load.regions} regions never woke`);
	return out;
}

if (import.meta.main)
	console.log(size_filters(process.cwd(), process.argv.includes('--base')).join(' '));
