<script lang="ts">
	import StampFromAbove from '$lib/StampFromAbove.svelte' with { wake: 'load', keep: 'stamp' };
	import Beside from '$lib/StampFromAbove.svelte' with { wake: 'load', keep: 'beside' };
</script>

<h1 data-static-shell id="pair-c-heading">The seed holds none again</h1>

<StampFromAbove from="seed" label="reader" />
<Beside from="none" label="beside" />
