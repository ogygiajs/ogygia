<script lang="ts">
	// A STATIC result — no interactivity, so it ships HTML only (partial: 'static').
	let { query } = $props<{ query: string }>();
</script>

<p class="pkg-empty">
	No package matches <strong>“{query}”</strong>. Try <em>svelte</em>, <em>kit</em>, or
	<em>vite</em>.
</p>

<style>
	.pkg-empty {
		margin: 0;
		padding: 0.85rem 1rem;
		border: 1px dashed var(--rule);
		background: var(--paper-2);
		color: var(--ink-2);
		font-size: 0.9rem;
	}
	.pkg-empty strong {
		color: var(--ink);
	}
</style>
