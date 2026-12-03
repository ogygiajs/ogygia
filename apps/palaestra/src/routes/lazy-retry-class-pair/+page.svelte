<script lang="ts">
	import StampFromAbove from '$lib/StampFromAbove.svelte' with { wake: 'load', keep: 'stamp' };
	import Beside from '$lib/StampFromAbove.svelte' with { wake: 'load', keep: 'beside' };
</script>

<h1 data-static-shell id="pair-a-heading">Two kept regions, the first reads the seed</h1>

<StampFromAbove from="seed" label="reader" />
<Beside from="none" label="beside" />

<p><a href="/lazy-retry-class-pair/b" data-to-b>to the page whose seed holds the class</a></p>
