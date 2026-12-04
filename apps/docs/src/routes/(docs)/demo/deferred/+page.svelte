<script lang="ts">
	// The server island demo, alone on a page so a frame can load it again. The server waits
	// `delay` ms before it renders, so the fallback stays on screen long enough to see.
	import '$lib/styles/widget.css';
	import ServerGreeting from '$lib/demos/ServerGreeting.svelte' with { render: 'deferred' };
</script>

<main class="dfd">
	<ServerGreeting salutation="Aloha" delay={600}>
		{#snippet ogygiaFallback()}
			<div class="widget widget--greeting widget--asleep" data-deferred-fallback>
				<div class="widget-head">
					<span class="widget-label">Server island</span>
					<span class="widget-state">fallback</span>
				</div>
				<p class="widget-wait"><span class="widget-spinner"></span>fetching from the server…</p>
				<p class="widget-meta">the page is here; this part comes next</p>
			</div>
		{/snippet}
	</ServerGreeting>
</main>

<style>
	:global(html),
	:global(body) {
		margin: 0;
		background: var(--paper);
	}
	.dfd {
		display: grid;
		justify-items: center;
		padding: 2px;
	}
	.dfd :global(.widget) {
		max-width: none;
		padding: 0;
		border: 0;
		background: none;
		gap: 0.6rem;
	}
	.dfd :global(.widget-head) {
		min-height: 0;
	}
</style>
