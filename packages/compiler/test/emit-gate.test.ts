import { describe, it, expect } from 'vitest';
import { join } from 'node:path';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import {
	island_host_loaded,
	parse_server_handoff,
	read_server_handoff,
	server_handoff_json,
	server_handoff_path,
	skipped_islands,
	skipped_islands_report,
	SKIPPED_LISTED
} from '../src/link/emit-gate.ts';
import { host_key } from '../src/program.ts';

// ─────────────────────────────────────────────────────────────────────────────
// The client-leg island emit gate. The prescan registers every marked import under src/ (both legs,
// same ids); the client leg must emit chunks only for islands whose HOST the server bundle actually
// contains. Regression: an app building a second route tree from the same source — the as-is build
// emitted the OTHER tree's boot islands, which imported a `.remote.ts` the server leg never analysed
// → Kit: "Expected to find metadata for remote file", build failed.
// ─────────────────────────────────────────────────────────────────────────────

const root = '/app';
const loaded = new Set([
	host_key(join(root, 'src/routes/+page.svelte')),
	host_key(join(root, 'src/lib/Host.svelte'))
]);

describe('island_host_loaded', () => {
	it('emits an island whose host the server leg transformed', () => {
		expect(island_host_loaded(join(root, 'src/routes/+page.svelte'), loaded)).toBe(true);
		// ids may carry a query / be unnormalised — same key rule as the registry
		expect(island_host_loaded(`${join(root, 'src/lib/Host.svelte')}?og-region`, loaded)).toBe(true);
	});

	it('skips an island whose host nothing in the server bundle imports', () => {
		expect(island_host_loaded(join(root, 'src/routes-v2/+page.svelte'), loaded)).toBe(false);
		expect(island_host_loaded(join(root, 'src/lib/catalog-v2/ProductBoot.svelte'), loaded)).toBe(
			false
		);
	});

	it('without a handoff (standalone / client-only build) every prescanned island is emitted', () => {
		expect(island_host_loaded(join(root, 'src/routes-v2/+page.svelte'), null)).toBe(true);
		expect(island_host_loaded(join(root, 'src/routes-v2/+page.svelte'), undefined)).toBe(true);
	});

	it('an island with no recorded host (bridge-registered library island) is always emitted', () => {
		expect(island_host_loaded(null, loaded)).toBe(true);
		expect(island_host_loaded(undefined, loaded)).toBe(true);
	});
});

describe('the report of the islands the gate left out (#2207)', () => {
	const skipped = (n: number) =>
		Array.from({ length: n }, (_, i) => ({
			island: `src/lib/Island${i}.svelte`,
			host: `src/routes/v2/${i}/+page.svelte`
		}));

	it('names each skipped island and the host the server bundle lacks, under the count', () => {
		const lines = skipped_islands_report(skipped(2)).split('\n');
		expect(lines[0]).toBe(
			"[ogygia] 2 island chunk(s) not emitted: their host modules are not in the server bundle (unreachable from this build's routes)."
		);
		expect(lines[1]).toBe('https://ogygiajs.dev/e/island_chunks_not_emitted?count=2');
		expect(lines.slice(2)).toEqual([
			'  src/lib/Island0.svelte  (host not in the server bundle: src/routes/v2/0/+page.svelte)',
			'  src/lib/Island1.svelte  (host not in the server bundle: src/routes/v2/1/+page.svelte)'
		]);
	});

	it('a long list stops at the cap with a count of the rest', () => {
		const lines = skipped_islands_report(skipped(SKIPPED_LISTED + 3)).split('\n');
		expect(lines.length).toBe(2 + SKIPPED_LISTED + 1);
		expect(lines.at(-2)).toContain(`src/lib/Island${SKIPPED_LISTED - 1}.svelte`);
		expect(lines.at(-1)).toBe('  +3 more');
	});

	it('names each path root-relative without its query, sorted by island then host', () => {
		expect(
			skipped_islands(root, [
				{ island: join(root, 'src/lib/B.svelte'), host: join(root, 'src/routes/b/+page.svelte') },
				{
					island: join(root, 'node_modules/pkg/A.svelte?og-region'),
					host: join(root, 'src/lib/Z.svelte')
				},
				{ island: join(root, 'src/lib/B.svelte'), host: join(root, 'src/routes/a/+page.svelte') }
			])
		).toEqual([
			{ island: 'node_modules/pkg/A.svelte', host: 'src/lib/Z.svelte' },
			{ island: 'src/lib/B.svelte', host: 'src/routes/a/+page.svelte' },
			{ island: 'src/lib/B.svelte', host: 'src/routes/b/+page.svelte' }
		]);
	});

	it('a list of exactly the cap has no tail', () => {
		const lines = skipped_islands_report(skipped(SKIPPED_LISTED)).split('\n');
		expect(lines.length).toBe(2 + SKIPPED_LISTED);
		expect(lines.at(-1)).not.toContain('more');
	});
});

describe('the handoff file', () => {
	it("lives under Kit outDir and round-trips the server leg's set and key", () => {
		expect(server_handoff_path('/app/.svelte-kit-v2')).toBe(
			'/app/.svelte-kit-v2/og-server-handoff.json'
		);
		const server_regions = [{ iid: 'r1', abs: join(root, 'lib/Slow.svelte') }];
		const handoff = parse_server_handoff(
			server_handoff_json([...loaded].sort(), 'k'.repeat(64), server_regions, null)
		);
		expect(handoff.hosts).toEqual(loaded);
		expect(handoff.build_key).toBe('k'.repeat(64));
		expect(handoff.server_regions).toEqual(server_regions);
	});

	it("carries the server bundle's feature word, or null when the server never loaded it", () => {
		expect(parse_server_handoff(server_handoff_json([], 'k', [], null, 92992)).word).toBe(92992);
		expect(parse_server_handoff(server_handoff_json([], 'k', [], null, null)).word).toBeNull();
		expect(parse_server_handoff('{"word":"92992"}').word).toBeNull();
	});

	it('tolerates a malformed handoff (nothing gated, never a throw on shape)', () => {
		const empty = {
			hosts: new Set(),
			build_key: '',
			server_regions: [],
			runtime: null,
			word: null
		};
		expect(parse_server_handoff('{"not":"an array"}')).toEqual(empty);
		expect(parse_server_handoff('null')).toEqual(empty);
		const mixed = parse_server_handoff(
			JSON.stringify({
				hosts: [1, null, '/a/b.svelte'],
				build_key: 7,
				server_regions: [null, { iid: 'r1' }, { iid: 'r2', abs: '/a/c.svelte' }],
				runtime: { marks: { live: true }, feature_hash: 7 }
			})
		);
		expect(mixed).toEqual({
			hosts: new Set(['/a/b.svelte']),
			build_key: '',
			server_regions: [{ iid: 'r2', abs: '/a/c.svelte' }],
			runtime: null,
			word: null
		});
	});

	it('reads as none when the server leg wrote nothing', () => {
		expect(read_server_handoff('/nonexistent-ogygia-out')).toBeNull();
	});

	it('reads as none when the server leg died mid-write (a torn handoff)', () => {
		const out = mkdtempSync(join(tmpdir(), 'og-handoff-torn-'));
		try {
			writeFileSync(server_handoff_path(out), '{"hosts": ["/app/src/routes/+pa');
			expect(read_server_handoff(out)).toBeNull();
		} finally {
			rmSync(out, { recursive: true, force: true });
		}
	});
});
