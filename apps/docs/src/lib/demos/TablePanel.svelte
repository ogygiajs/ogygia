<script lang="ts">
	import '$lib/styles/widget.css';

	let { title, rows }: { title: string; rows: number[] } = $props();
	let desc = $state(false);
	const sorted = $derived([...rows].sort((a, b) => (desc ? b - a : a - b)));
</script>

<div class="widget widget--fill" data-panel="table">
	<div class="widget-head">
		<span class="widget-label">{title}</span>
		<span class="widget-state">table · own state</span>
	</div>
	<ul class="widget-list">
		{#each sorted as v, i (i)}
			<li><span class="widget-key">row {i + 1}</span><span>{v}</span></li>
		{/each}
	</ul>
	<div class="widget-row">
		<span class="widget-meta">{rows.length} rows</span>
		<button type="button" onclick={() => (desc = !desc)}>Sort {desc ? '↑' : '↓'}</button>
	</div>
</div>
