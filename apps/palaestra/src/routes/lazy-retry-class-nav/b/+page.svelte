<script lang="ts">
	// The navigation's target (../+page.svelte): its seed holds the class, and the island is the one
	// the previous page had, kept by the router.
	import StampFromAbove from '$lib/StampFromAbove.svelte' with { wake: 'load', keep: 'stamp' };
</script>

<h1 data-static-shell id="nav-b-heading">After the navigation</h1>

<StampFromAbove from="seed" label="kept" />

<p><a href="/lazy-retry-class-nav" data-to-a>back to the page whose seed holds none</a></p>
<p><a href="/lazy-retry-class-nav/b2" data-to-b2>to a second page whose seed holds the class</a></p>
