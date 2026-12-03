<script lang="ts">
	import { onMount } from 'svelte';

	let { text = '' }: { text?: string } = $props();
	onMount(() => {
		throw new Error('a first effect threw');
	});
</script>

<p data-testid="label">{text}</p>
