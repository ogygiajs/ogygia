<script lang="ts">
	import Fold from '$lib/slot-markup/Fold.svelte' with { wake: 'load' };
	import Tally from '$lib/slot-markup/Tally.svelte' with { wake: 'load' };
</script>

<Fold name="outer"><Fold name="inner"><Tally name="nested" start={4} /></Fold></Fold>
