<script lang="ts">
	import Fold from '$lib/slot-markup/Fold.svelte' with { wake: 'load' };
	import Tally from '$lib/slot-markup/Tally.svelte' with { wake: 'load' };
</script>

<Fold name="mid"><Tally name="mid" start={7} /></Fold>
