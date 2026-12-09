<script lang="ts">
	import { onMount } from 'svelte';
	let on = $state(false);
	onMount(() => (on = false));
</script>

{#if on}<p data-woke>never</p>{/if}
