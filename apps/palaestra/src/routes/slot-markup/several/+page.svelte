<script lang="ts">
	import Pair from '$lib/slot-markup/Pair.svelte' with { wake: 'load' };
	import Tally from '$lib/slot-markup/Tally.svelte' with { wake: 'load' };
</script>

<Pair>
	<Tally name="main" start={1} />
	{#snippet aside()}<Tally name="aside" start={2} />{/snippet}
</Pair>
