<script lang="ts">
	// A PAGE WHOSE NAVIGATION IS CALLED OFF (e2e/lazy-chunk-retry.spec.ts, #2289): its seed holds
	// the class, and its own stylesheet (over Kit's inline threshold, so a file the router waits
	// for before it swaps the page in) lets the test hold the navigation after the page settled the
	// class, then call it off.
	import StampFromAbove from '$lib/StampFromAbove.svelte' with { wake: 'load' };
</script>

<h1 data-static-shell class="called-off-mark">A page whose navigation is called off</h1>

<StampFromAbove from="seed" label="called-off" />

<style>
	.called-off-mark {
		font-family: Georgia, 'Times New Roman', Times, serif;
		font-size: 2.25rem;
		font-weight: 600;
		letter-spacing: 0.02em;
		line-height: 1.2;
		margin: 1.5rem 0 1rem;
		padding: 0.5rem 0.75rem;
		border-left: 4px solid rgb(120, 60, 200);
		background: linear-gradient(90deg, rgba(120, 60, 200, 0.08), rgba(120, 60, 200, 0));
		color: rgb(40, 20, 70);
		text-shadow: 0 1px 0 rgba(255, 255, 255, 0.6);
		text-transform: none;
		word-spacing: 0.05em;
	}
	.called-off-mark::after {
		content: ' (its navigation is called off before this page shows)';
		display: inline-block;
		margin-left: 0.5rem;
		font-size: 0.875rem;
		font-style: italic;
		color: rgb(110, 90, 140);
		opacity: 0.8;
	}
</style>
