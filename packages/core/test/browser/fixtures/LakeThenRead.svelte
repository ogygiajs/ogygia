<script lang="ts">
	import Region from '../../../src/Region.svelte';
	let { open = true, read = () => '3' }: { open?: boolean; read?: () => string } = $props();
</script>

<h2 tabindex="-1">Cart</h2>
{#if open}<div>
		<Region __og={{ mode: 'lake', entry: 'lake-then-read' }}><b>frozen</b></Region>
	</div>{/if}
<p>{read()}</p>
