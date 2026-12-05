<script lang="ts">
	import Fold from '$lib/slot-markup/Fold.svelte' with { wake: 'load' };
	import Breaks from '$lib/slot-markup/Breaks.svelte' with { wake: 'load' };
</script>

<Fold name="failed"><Breaks /></Fold>
