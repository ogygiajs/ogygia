<script lang="ts">
	// A SOFT REFRESH WHOSE SEED HOLDS A CLASS WHOSE MODULE FAILS (e2e/lazy-chunk-retry.spec.ts,
	// #2289): the first seed holds none; once the test sets its cookie, `invalidateAll` brings one
	// that does, and no island wakes to read it again.
	import StampFromAbove from '$lib/StampFromAbove.svelte' with { wake: 'load' };
</script>

<h1 data-static-shell>A refresh whose seed holds a class</h1>

<StampFromAbove from="seed" label="refresh" />
