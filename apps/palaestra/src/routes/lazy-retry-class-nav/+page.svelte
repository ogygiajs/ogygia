<script lang="ts">
	// A NAVIGATION TO A SEED THAT HOLDS A CLASS WHOSE MODULE FAILS (e2e/lazy-chunk-retry.spec.ts,
	// #2289): this page's seed holds none; the next one's (./b) does. The island is on both pages,
	// so the router keeps it, and no island wakes on the next page to read its seed again.
	import StampFromAbove from '$lib/StampFromAbove.svelte' with { wake: 'load', keep: 'stamp' };
</script>

<h1 data-static-shell>Before the navigation</h1>

<StampFromAbove from="seed" label="kept" />

<p>
	<a href="/lazy-retry-class-nav/b" data-to-b data-sveltekit-preload-data="hover"
		>to the page whose seed holds the class</a
	>
</p>
