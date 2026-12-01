<script lang="ts">
	// A CLASS IN THE PAGE SEED WHOSE MODULE FAILS TO DOWNLOAD (e2e/lazy-chunk-retry.spec.ts, #2289):
	// the load returns a transportable class, and one island reads it from `page.data`, never as a
	// prop; the other reads nothing, and must wake whatever the class does.
	import StampFromAbove from '$lib/StampFromAbove.svelte' with { wake: 'load' };
</script>

<h1 data-static-shell>A class in the page seed whose module fails</h1>

<StampFromAbove from="seed" label="seed" />
<StampFromAbove from="none" label="other" />
