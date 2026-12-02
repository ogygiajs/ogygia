import { describe, expect, it } from 'vitest';
import { fc } from '@ogygia/config/sim';
import { inspectRegions } from '../src/inspect/index.ts';

describe('inspectRegions', () => {
	it('lists each marked import with what the build made of it and a plain sentence', () => {
		const r = inspectRegions(
			"<script>import Counter from './Counter.svelte' with { wake: 'visible' }; import Box from './Box.svelte' with { wake: 'none' };</script><Counter /><Box />"
		);
		expect(r.ok).toBe(true);
		expect(r.error).toBeNull();
		expect(r.code).toEqual(expect.any(String));
		expect(r.regions.map((x) => [x.local, x.component, x.kind, x.attributes])).toEqual([
			['Counter', './Counter.svelte', 'hydrate', { wake: 'visible' }],
			['Box', './Box.svelte', 'lake', { wake: 'none' }]
		]);
		expect(r.regions[0].id).not.toBe('');
		expect(r.regions[0].explain).toContain('JS wakes on visible');
		expect(r.regions[1].explain).toContain('a lake');
	});

	it('a deferred region is a defer with its fetch timing in the sentence', () => {
		const r = inspectRegions(
			"<script>import Feed from './Feed.svelte' with { render: 'deferred', fetch: 'idle' };</script><Feed />"
		);
		expect(r.regions[0].kind).toBe('defer');
		expect(r.regions[0].explain).toContain('(on idle)');
	});

	it('a source the build refuses comes back not ok, with the leg and its coded error', () => {
		const r = inspectRegions(
			"<script>import P from './P.svelte' with { preset: 'nope' };</script><P />",
			{ filename: 'Page.svelte' }
		);
		expect(r.ok).toBe(false);
		expect(r.code).toBeNull();
		expect(r.error).toEqual({
			leg: 'server',
			code: 'region_import_invalid',
			message: expect.stringContaining("unknown preset 'nope'")
		});
		expect(r.error?.message).toContain('src/routes/Page.svelte');
		expect(r.regions).toEqual([
			expect.objectContaining({ local: 'P', kind: '(mark only)', id: '' })
		]);
	});

	it('a component with no marks is ok, unchanged, with no regions', () => {
		const r = inspectRegions('<h1>hi</h1>');
		expect(r).toEqual({ ok: true, error: null, code: '<h1>hi</h1>', regions: [] });
	});

	it('never throws on any string', () => {
		fc.assert(
			fc.property(
				fc.oneof(
					fc.string(),
					fc.constantFrom(
						'{#if}',
						'<script>',
						"<script>import W from './W.svelte' with { wake: 'load' }</script><W />",
						"<script>import B from './B.svelte' with { render: 'deferred', wake: 'load' }</script><B />"
					)
				),
				fc.boolean(),
				(source, csr) => {
					const r = inspectRegions(source, { csr });
					expect(r.ok).toBe(r.error === null);
				}
			),
			{ numRuns: 150 }
		);
	}, 120_000);
});
