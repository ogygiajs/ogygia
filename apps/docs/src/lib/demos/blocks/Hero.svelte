<script lang="ts">
	let { title = '', tagline = '' }: { title?: string; tagline?: string } = $props();
</script>

<div class="blk blk-hero">
	<h4>{title}</h4>
	{#if tagline}<p>{tagline}</p>{/if}
</div>

<style>
	.blk-hero {
		padding: 1rem 1.1rem;
		border: 1px solid var(--g);
		background: var(--g-soft);
	}
	.blk-hero h4 {
		margin: 0 0 0.25rem;
		font: 650 1.35rem/1.1 var(--font-body);
		font-stretch: 82%;
		letter-spacing: -0.03em;
		color: var(--ink);
	}
	.blk-hero p {
		margin: 0;
		font-size: 0.875rem;
		color: var(--ink-2);
	}
</style>
