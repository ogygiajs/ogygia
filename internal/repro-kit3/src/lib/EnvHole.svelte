<script>
	// A server island whose answer holds an island that reads $app/env/public: the island arrives in
	// the hole's answer, after the page.
	import EnvReader from './EnvReader.svelte' with { wake: 'load' };
	let { ogygiaFallback } = $props();
</script>

<EnvReader where="hole" />
