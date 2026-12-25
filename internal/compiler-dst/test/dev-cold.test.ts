// DEV MATCHES A COLD START: a dev server that saw a run of edits (files added, changed, deleted, one
// at a time as an editor saves them) serves what a fresh dev server on the final files serves, and
// knows the same registry, marks and route worlds. A failure prints the shrunk shapes and the seed.
import { describe, test, expect } from 'vitest';
import fc from 'fast-check';
import { app_files, app_shape } from '../src/app.ts';
import { snapshot } from '../src/session.ts';
import { cold_server, dev_server, edit, grow_only_missing, type Server } from '../src/dev.ts';
import { ranked } from '../src/order.ts';
import { dedent } from '../../../packages/core/src/contract/dedent.ts';
import { LIB, ROUTES } from '../src/app.ts';

const RUNS = (ci: number) => Number(process.env.DST_RUNS) || ci;

const seen = (server: Server) => snapshot(server.s, server.served());

/** The edits from `from` to `to`, one per file that differs, in a seeded order. */
function edits(
	from: Record<string, string>,
	to: Record<string, string>,
	seed: number
): [string, string | null][] {
	const out: [string, string | null][] = [];
	for (const f of new Set([...Object.keys(from), ...Object.keys(to)]))
		if (from[f] !== to[f]) out.push([f, to[f] ?? null]);
	return ranked(out, seed, 'edits', ([f]) => f);
}

describe('dev matches a cold start', () => {
	test('a page module added after another while dev runs gives the router css roots a cold start does', async () => {
		const components = [
			{ uses: [], state: false },
			{ uses: [], state: false }
		];
		const routes = [
			{
				dir: '' as const,
				page: true,
				layout: false,
				page_csr: 'unset' as const,
				layout_csr: 'unset' as const,
				uses: []
			}
		];
		const first = app_files({ components, routes, pages: [null, [1]] });
		const dev = dev_server(first);
		await dev.serve();
		const files = app_files({ components, routes, pages: [[0], [1]] });
		for (const [f, text] of edits(first, files, 0)) edit(dev, f, text);
		await dev.serve();
		expect(seen(dev)).toEqual(seen(await cold_server(files, { dev: true, widen: dev.s })));
	});

	test('after any run of edits', async () => {
		await fc.assert(
			fc.asyncProperty(
				app_shape,
				fc.array(app_shape, { minLength: 1, maxLength: 3 }),
				fc.nat(),
				async (first, next, seed) => {
					let files = app_files(first);
					const dev = dev_server(files);
					await dev.serve();
					for (const [i, shape] of next.entries()) {
						const to = app_files(shape);
						for (const [f, text] of edits(files, to, seed + i)) edit(dev, f, text);
						files = to;
						await dev.serve();
						const cold = await cold_server(files, { dev: true });
						expect(grow_only_missing(dev.s, cold.s)).toEqual([]);
						expect(seen(dev)).toEqual(seen(await cold_server(files, { dev: true, widen: dev.s })));
					}
				}
			),
			{ numRuns: RUNS(40) }
		);
	});
});

describe('the oracle forgives no fixed bug', () => {
	const PAGE = `${ROUTES}/+page.svelte`;
	const page_of = (imports: string[], body: string) =>
		`${dedent`
			<script>
			${imports.join('\n')}
			</script>
		`}\n${body}\n`;

	test('a server manifest served with its lines in another order is a mismatch (#1399)', async () => {
		const files = {
			[`${LIB}/C0.svelte`]: '<p>C0</p>\n',
			[`${LIB}/C1.svelte`]: '<p>C1</p>\n',
			[PAGE]: page_of(
				[
					`import C0 from '$lib/C0.svelte' with { render: 'deferred' };`,
					`import C1 from '$lib/C1.svelte' with { render: 'deferred' };`
				],
				'<C0 />\n<C1 />'
			)
		};
		const dev = dev_server(files);
		await dev.serve();
		const key = 'ssr \0ogygia:server/server-manifest';
		const manifest = dev.cache.get(key);
		expect(typeof manifest).toBe('string');
		const lines = (manifest as string).split('\n');
		const rows = lines.filter((l) => l.startsWith('export const region_'));
		expect(rows.length).toBeGreaterThan(1);
		// @why #1399 served the manifest in registration order (test: this one)
		dev.cache.set(
			key,
			lines.map((l) => (rows.includes(l) ? rows[rows.length - 1 - rows.indexOf(l)] : l)).join('\n')
		);
		expect(seen(dev)).not.toEqual(seen(await cold_server(files, { dev: true, widen: dev.s })));
	});

	test('a csr=false page whose first idle region names no module to reload is a mismatch (#1376)', async () => {
		const first = {
			[`${LIB}/C0.svelte`]: '<p>C0</p>\n',
			[`${ROUTES}/+layout.ts`]: 'export const csr = false;\n',
			[PAGE]: '<h1>page</h1>\n'
		};
		const dev = dev_server(first);
		await dev.serve();
		const files = {
			...first,
			[PAGE]: page_of([`import C0 from '$lib/C0.svelte' with { wake: 'idle' };`], '<C0 />')
		};
		edit(dev, PAGE, files[PAGE]);
		// @why #1376: a transform that moved the marks named nothing to reload (test: this one)
		dev.s.compiler.moved = () => [];
		await dev.serve();
		expect(seen(dev)).not.toEqual(seen(await cold_server(files, { dev: true, widen: dev.s })));
	});
});
