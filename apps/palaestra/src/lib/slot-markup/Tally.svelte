<script lang="ts">
	let { name, start = 0 }: { name: string; start?: number } = $props();
	// svelte-ignore state_referenced_locally
	let n = $state(start);
</script>

<button data-tally={name} onclick={() => (n += 1)}>{n}</button>
