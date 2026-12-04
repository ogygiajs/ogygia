<script lang="ts">
	import '$lib/styles/widget.css';

	let { title, rows }: { title: string; rows: number[] } = $props();
	// svelte-ignore state_referenced_locally
	let bars = $state([...rows]);
	const max = $derived(Math.max(...bars, 1));
</script>

<div class="widget widget--fill" data-panel="chart">
	<div class="widget-head">
		<span class="widget-label">{title}</span>
		<span class="widget-state">chart · own state</span>
	</div>
	<div class="chart" aria-label="Bar chart">
		{#each bars as b, i (i)}
			<span class="bar" style:height="{(b / max) * 100}%" title={String(b)}></span>
		{/each}
	</div>
	<div class="widget-row">
		<span class="widget-meta">{bars.length} bars</span>
		<button type="button" onclick={() => bars.push(1 + ((bars.length * 7) % 9))}>Add bar</button>
	</div>
</div>

<style>
	.chart {
		display: flex;
		align-items: flex-end;
		gap: 4px;
		height: 72px;
		padding: 6px;
		border: 1px solid var(--hair);
		background: var(--paper-2);
	}
	.bar {
		flex: 1;
		min-width: 4px;
		background: var(--g);
	}
</style>
