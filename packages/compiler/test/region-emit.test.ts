import { describe, expect, it } from 'vitest';
import {
	FOREIGN_HYDRATE_MARK,
	island_entry_source,
	lake_wrapper_source,
	make_region_binding,
	make_wake_island,
	rewrite_lake_import_to_placeholder
} from '../src/region/emit.ts';

const COMPONENT = '/app/src/lib/Block.svelte';
const ENTRY = 'ogygia:region/entry/abc123.js';
const URL = '/_app/immutable/og-region.abc123.js';

const held = (extra: { hydrate?: string; hydrateMargin?: string } = {}) =>
	make_region_binding({
		iid: 'abc123',
		componentPath: COMPONENT,
		entryPath: ENTRY,
		hostPath: '/app/src/lib/registry.ts',
		moduleUrl: URL,
		identity: 'x',
		...extra
	});

const wake = (strategy: string, options?: Record<string, unknown>) =>
	make_wake_island({
		iid: 'abc123',
		componentPath: COMPONENT,
		entryPath: ENTRY,
		wrapperPath: 'ogygia:region/wrapper/abc123.svelte',
		moduleUrl: URL,
		strategy,
		options,
		hostPath: '/app/src/routes/+page.svelte',
		identity: 'x'
	});

describe('the island entry', () => {
	it('registers the transportable codecs before the component, so a prop decodes without its class', () => {
		const src = island_entry_source(COMPONENT, 'abc123');
		expect(src.startsWith(`import 'ogygia:region/transportables-eager';\n`)).toBe(true);
	});

	it('cut at the foreign-hydrate mark, the entry imports nothing of the runtime', () => {
		const src = island_entry_source(COMPONENT, 'abc123');
		const own = src.slice(0, src.indexOf(FOREIGN_HYDRATE_MARK));
		expect(own).toContain('export default __OgygiaComp_abc123;');
		expect(own).not.toContain('ogygia/internal');
	});
});

describe('the held binding', () => {
	it('renders through the shared helper and tells it whether the region wakes, and which region it is', () => {
		expect(held().bindingSsrSource).toContain(
			`__renderHtml: (props, wakes) => __ogRegionHtml(__ogRegionComp, "${URL}", props, wakes, "abc123")`
		);
	});

	it('bakes a rootMargin only beside a baked schedule', () => {
		expect(held({ hydrateMargin: '100px' }).bindingSsrSource).not.toContain('__hydrateMargin');
		expect(held({ hydrate: 'visible', hydrateMargin: '100px' }).bindingSsrSource).toContain(
			'__hydrateMargin: "100px"'
		);
	});
});

describe('the wake binding', () => {
	it('its client leg is metadata only: no component, no signer, no server import', () => {
		const r = wake('load');
		expect(r.bindingSsrSource).toContain('__component: __ogRegionComp, __sign: __ogRegionSign');
		for (const banned of ['ogygia/internal/server', '__sign', '__component', COMPONENT])
			expect(r.bindingClientSource).not.toContain(banned);
	});

	it('its server render names its region (only a held one has a build answer; this one still looks its page up)', () => {
		expect(wake('load').bindingSsrSource).toContain(
			`__renderHtml: (props, wakes) => __ogRegionHtml(__ogRegionComp, "${URL}", props, wakes, "abc123")`
		);
	});

	it('bakes a margin only for the visible schedule', () => {
		expect(wake('idle', { margin: '200px' }).bindingClientSource).not.toContain('__hydrateMargin');
		expect(wake('visible', { margin: '200px' }).bindingClientSource).toContain(
			'__hydrateMargin: "200px"'
		);
	});
});

describe('the lake wrapper', () => {
	it('only an swr lake carries an endpoint schedule and its margin; every lake hands Region its props', () => {
		const swr = lake_wrapper_source(
			'abc123',
			COMPONENT,
			{ remount: 'swr', margin: '10px' },
			undefined
		);
		expect(swr).toContain('remount: "swr", when: "load", margin: "10px" }');
		expect(swr).toContain('{__og} {__props}>');
		const cache = lake_wrapper_source('abc123', COMPONENT, { margin: '10px' }, undefined);
		expect(cache).toContain('remount: "cache" }');
		expect(cache).toContain('{__og} {__props}>');
		for (const banned of ['when: ', 'margin: ']) expect(cache).not.toContain(banned);
	});

	it('the placeholder rewrite matches a named import by its local name, not its exported one', () => {
		const ph = 'ogygia:lake-placeholder';
		const aliased = rewrite_lake_import_to_placeholder(
			`import { Foo as Lake, Bar } from './x';`,
			'Lake',
			ph
		);
		expect(aliased.startsWith(`import Lake from "${ph}";`)).toBe(true);
		expect(aliased).toContain(`import { Bar } from "./x"`);
		expect(aliased).not.toContain('Foo');
		const exported_only = `import { Lake as Other } from './x';`;
		expect(rewrite_lake_import_to_placeholder(exported_only, 'Lake', ph)).toBe(exported_only);
	});
});
