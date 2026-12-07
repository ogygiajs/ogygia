<script lang="ts">
	let { nm, read }: { nm: string[]; read: () => string } = $props();
</script>

{#each nm as n (n)}<input name={n} />{/each}
<p>{read()}</p>
