<script module lang="ts">
	// Baked ONCE at MODULE-eval, not per render. In a prod build (prerender = true) that is BUILD time —
	// frozen into the static shell file. In the dev server it is module-load time, cached across
	// requests — so the shell stays frozen on reload in dev too, matching prod. (Instance scope would
	// call `new Date()` every request, making the "static shell" look dynamic in dev.)
	const built = new Date().toLocaleTimeString();
</script>

<script lang="ts">
	import '$lib/styles/widget.css';
	import PprClock from './PprClock.svelte' with { render: 'deferred' };

	// The hole re-renders fresh on each reload because a deferred hole is dynamic by default: with no
	// `maxAge` preset it is served `Cache-Control: no-store`. (Opt into caching via a preset's `maxAge`.)
</script>

<main class="ppr">
	<div class="widget" data-ppr-shell>
		<div class="widget-head">
			<span class="widget-label">Shell</span>
			<span class="widget-state">baked at build</span>
		</div>
		<span class="widget-value widget-value--time">{built}</span>
		<p class="widget-meta">a static file · never changes</p>
	</div>

	<PprClock>
		{#snippet ogygiaFallback()}
			<div class="widget widget--asleep">
				<div class="widget-head">
					<span class="widget-label">Hole</span>
					<span class="widget-state">fallback</span>
				</div>
				<p class="widget-wait"><span class="widget-spinner"></span>fetching…</p>
				<p class="widget-meta">fetched per request</p>
			</div>
		{/snippet}
	</PprClock>
</main>

<style>
	:global(html),
	:global(body) {
		margin: 0;
		background: var(--paper);
	}
	.ppr {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
		gap: 0.75rem;
		padding: 2px;
	}
	.ppr :global(.widget) {
		max-width: none;
	}
</style>
