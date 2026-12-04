<script lang="ts">
	import Tally from '$lib/Tally.svelte' with { wake: 'load' };

	let { data } = $props();
</script>

<h1>Router off</h1>
<p data-server-tally>{data.tally}</p>

<Tally />
