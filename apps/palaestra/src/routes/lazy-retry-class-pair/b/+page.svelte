<script lang="ts">
	import StampFromAbove from '$lib/StampFromAbove.svelte' with { wake: 'load', keep: 'stamp' };
	import Beside from '$lib/StampFromAbove.svelte' with { wake: 'load', keep: 'beside' };
</script>

<h1 data-static-shell id="pair-b-heading">The seed holds the class</h1>

<StampFromAbove from="seed" label="reader" />
<Beside from="none" label="beside" />

<p><a href="/lazy-retry-class-pair/c" data-to-c>to a page whose seed holds none</a></p>
