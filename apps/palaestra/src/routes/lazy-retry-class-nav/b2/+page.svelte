<script lang="ts">
	// A second page whose seed holds the class (../b): a navigation between the two brings a new
	// page that must try the class afresh, not read the page before's give-up.
	import StampFromAbove from '$lib/StampFromAbove.svelte' with { wake: 'load', keep: 'stamp' };
</script>

<h1 data-static-shell id="nav-b2-heading">The second page whose seed holds the class</h1>

<StampFromAbove from="seed" label="kept" />

<p><a href="/lazy-retry-class-nav/b" data-to-b>back to the first page whose seed holds it</a></p>
