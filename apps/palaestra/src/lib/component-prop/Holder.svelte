<script lang="ts">
	import type { Component } from 'svelte';
	let { as: As }: { as?: Component } = $props();
</script>

<div data-cp-holder>
	{#if As}<As />{/if}
</div>
