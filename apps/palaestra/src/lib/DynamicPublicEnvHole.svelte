<script>
	// A server island whose answer holds an island that reads Kit 2's dynamic public env: the island
	// arrives in the hole's answer, after the page.
	import DynamicPublicEnvRead from './DynamicPublicEnvRead.svelte' with { wake: 'load' };
	let { ogygiaFallback } = $props();
</script>

<DynamicPublicEnvRead where="hole" />
