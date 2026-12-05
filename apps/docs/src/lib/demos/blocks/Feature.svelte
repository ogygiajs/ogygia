<script lang="ts">
	let { title = '', body = '' }: { title?: string; body?: string } = $props();
</script>

<div class="blk blk-feature">
	<strong>{title}</strong>
	<p>{body}</p>
</div>

<style>
	.blk-feature {
		padding: 0.8rem 0.9rem;
		border: 1px solid var(--hair);
		background: var(--paper-2);
	}
	.blk-feature strong {
		display: block;
		margin-bottom: 0.2rem;
		font: 600 0.95rem/1.3 var(--font-body);
		color: var(--ink);
	}
	.blk-feature p {
		margin: 0;
		font-size: 0.875rem;
		color: var(--ink-2);
	}
</style>
