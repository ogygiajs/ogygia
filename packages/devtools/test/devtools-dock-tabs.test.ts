// The Lens and Hub tabs, rendered with the page they read stubbed (#2304): a plain lake has nothing
// to wait for, every hub family is coloured, and the empty Hub tab names no page of ogygia's own labs.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';
import type { RegionInfo } from '../src/devtools/regions.ts';

const page = { regions: [] as RegionInfo[], events: [] as object[] };

vi.mock('../src/devtools/regions.ts', async (real) => ({
	...(await real<typeof import('../src/devtools/regions.ts')>()),
	all_regions: () => page.regions,
	region_name: (entry: string | null) => (entry ?? '').replace(/^\/|\.js$/g, ''),
	region_transitive: () => null
}));
vi.mock('@ogygia/core/events', async (real) => ({
	...(await real<typeof import('@ogygia/core/events')>()),
	snapshot: () => page.events
}));

const { default: LensTab } = await import('../src/devtools/LensTab.svelte');
const { default: HubTab } = await import('../src/devtools/HubTab.svelte');

afterEach(() => {
	page.regions = [];
	page.events = [];
});

const text = (html: string) =>
	html
		.replace(/<!--[^>]*-->/g, '')
		.replace(/<[^>]+>/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();

const region = (kind: RegionInfo['kind'], o: Partial<RegionInfo> = {}): RegionInfo => ({
	el: {} as Element,
	kind,
	wake: kind === 'lake' ? 'none' : 'load',
	entry: `/${kind}.js`,
	src: null,
	fp: null,
	hydrated: false,
	...o
});

describe('the Lens tab', () => {
	it('a plain lake reads as static server HTML, never as pending', () => {
		page.regions = [region('lake')];
		const shown = text(render(LensTab, { props: { tick: 0 } }).body);
		expect(shown).not.toContain('pending');
		expect(shown).toContain('static');
	});

	it('a hole still reads as pending until its answer fills it', () => {
		page.regions = [region('hole')];
		expect(text(render(LensTab, { props: { tick: 0 } }).body)).toContain('pending');
		page.regions = [region('hole', { hydrated: true })];
		expect(text(render(LensTab, { props: { tick: 0 } }).body)).toContain('filled');
	});
});

describe('the Hub tab', () => {
	const FALLBACK = '#64748b';
	it('every hub family the transport carries has its own colour, derived too', () => {
		const families = ['wire', 'store', 'snippet', 'fn', 'derived', 'region'];
		page.events = families.map((kind, i) => ({
			domain: 'hub',
			name: 'hub.mint',
			kind,
			id: `id${i}`,
			tag: ''
		}));
		const html = render(HubTab, { props: { tick: 0 } }).body;
		const colours = [...html.matchAll(/background:\s*([^;"]+)/g)].map((m) => m[1].trim());
		expect(colours).toHaveLength(families.length);
		expect(colours).not.toContain(FALLBACK);
		expect(new Set(colours).size).toBe(families.length);
	});

	it('with no hub activity it names no page of ogygia’s own labs', () => {
		const shown = text(render(HubTab, { props: { tick: 0 } }).body);
		expect(shown).toContain('no hub activity');
		expect(shown).not.toMatch(/\/transportable|\/lab\//);
	});
});
