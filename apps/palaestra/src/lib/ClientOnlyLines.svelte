<script lang="ts">
	import { onMount } from 'svelte';
	let on = $state(false);
	onMount(() => (on = true));
</script>

{#if on}
	<p data-woke>woke</p>
{/if}
{#if on}
	<p>and stayed</p>
{/if}
