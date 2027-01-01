<script lang="ts">
	// "Islands as values": two marked imports kept in a `views` map, and a list of panels that each
	// picks its component by `kind`. Every placement is its own island with its own state; the two
	// components make two wrapper modules and two chunks, however many panels use them.
	import '$lib/styles/widget.css';
	import { page } from '$app/state';
	import ChartPanel from '$lib/demos/ChartPanel.svelte' with { wake: 'visible' };
	import TablePanel from '$lib/demos/TablePanel.svelte' with { wake: 'visible' };

	type Kind = 'chart' | 'table';
	const views = { chart: ChartPanel, table: TablePanel };

	const DEFAULT: Kind[] = ['chart', 'table', 'chart', 'table'];
	const ROWS = [
		[3, 7, 4, 9, 5],
		[12, 4, 8, 2],
		[6, 2, 8, 3, 7],
		[5, 9, 1, 6]
	];
	const asked = (page.url.searchParams.get('kinds') ?? '').split(',');
	const kinds: Kind[] = DEFAULT.map((d, i) =>
		asked[i] === 'chart' || asked[i] === 'table' ? asked[i] : d
	);
	const panels = kinds.map((kind, i) => ({ kind, title: `panel ${i + 1}`, rows: ROWS[i] }));

	function flipped(i: number): string {
		const next = kinds.map((k, j) => (j === i ? (k === 'chart' ? 'table' : 'chart') : k));
		return `?kinds=${next.join(',')}`;
	}
</script>

<main class="views">
	<div class="views-grid">
		{#each panels.map((panel) => [panel, views[panel.kind]] as const) as [panel, Panel], i (i)}
			<div class="views-cell">
				<Panel title={panel.title} rows={panel.rows} />
				<a class="views-switch" href={flipped(i)} data-sveltekit-reload>
					show as {panel.kind === 'chart' ? 'table' : 'chart'} ⇄
				</a>
			</div>
		{/each}
	</div>
	<p class="widget-meta views-note">
		2 components · 1 chunk each · {panels.length} placements ·
		{kinds.filter((k) => k === 'chart').length} chart, {kinds.filter((k) => k === 'table').length} table
	</p>
</main>

<style>
	:global(html),
	:global(body) {
		margin: 0;
		background: var(--paper);
	}
	.views {
		display: grid;
		gap: 0.75rem;
		padding: 2px;
	}
	.views-grid {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr));
		gap: 0.75rem;
	}
	.views-cell {
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
	}
	.views-cell :global(.widget) {
		flex: 1;
	}
	.views-switch {
		align-self: flex-start;
		font: 500 0.6875rem/1 var(--font-mono);
		color: var(--g-ink);
		text-decoration: underline;
		text-underline-offset: 0.2em;
	}
</style>
