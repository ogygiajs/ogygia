<script lang="ts">
	import Fold from './Fold.svelte' with { wake: 'load' };
	import Tally from './Tally.svelte' with { wake: 'load' };
	let { name = 'hole' }: { name?: string; ogygiaFallback?: unknown } = $props();
</script>

<Fold {name}><Tally {name} start={3} /></Fold>
