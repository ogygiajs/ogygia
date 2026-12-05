<script lang="ts">
	import Fold from '$lib/slot-markup/Fold.svelte' with { wake: 'load' };
	import Tally from '$lib/slot-markup/Tally.svelte' with { wake: 'load' };
</script>

<Fold name="one"><Tally name="a" start={1} /><Tally name="b" start={2} /></Fold>
<Fold name="two"><Tally name="c" start={3} /></Fold>
